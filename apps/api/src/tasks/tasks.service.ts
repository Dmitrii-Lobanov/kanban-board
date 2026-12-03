import type {
  EditTaskRequest,
  PlaceTaskRequest,
} from '@kanban-board/contracts';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TaskPriority,
  WorkspaceRole,
  type BoardChangeKind,
  type Prisma as PrismaTypes,
} from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { mapTaskResponse } from '../boards/board-response.mapper';
import { CreateTaskDto } from './dto/create-task.dto';
import { DeleteTaskDto } from './dto/delete-task.dto';
import { MoveTaskDto } from './dto/move-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

type TransactionClient = PrismaTypes.TransactionClient;

type TaskPositionSnapshot = {
  id: string;
  columnId: string;
  position: number;
  version: number;
};

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  async createTask(userId: string, dto: CreateTaskDto) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const task = await this.prisma.$transaction(
          async (transaction) => {
            const column = await transaction.column.findFirst({
              where: {
                id: dto.columnId,
                board: {
                  workspace: {
                    members: {
                      some: {
                        userId,
                        role: {
                          in: [WorkspaceRole.OWNER, WorkspaceRole.MEMBER],
                        },
                      },
                    },
                  },
                },
              },
              select: {
                id: true,
                boardId: true,
                board: { select: { workspaceId: true } },
              },
            });

            if (!column) {
              throw new NotFoundException('Column not found.');
            }

            const position = await transaction.task.count({
              where: { columnId: column.id },
            });

            await this.assertWorkspaceAssignee(
              transaction,
              dto.assigneeId,
              column.board.workspaceId,
            );

            const created = await transaction.task.create({
              data: {
                title: dto.title.trim(),
                description: dto.description?.trim() || null,
                priority: dto.priority ?? TaskPriority.MEDIUM,
                columnId: column.id,
                position,
                assigneeId: dto.assigneeId ?? null,
              },
              include: { assignee: true },
            });

            await this.appendBoardChange(
              transaction,
              column.boardId,
              created.id,
              'TASK_CREATED',
            );

            return created;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );

        return mapTaskResponse(task);
      } catch (error) {
        if (this.isRetryableOrderingConflict(error)) {
          if (attempt < 2) {
            continue;
          }

          throw new ConflictException(
            'Unable to create task. Please try again.',
          );
        }

        throw error;
      }
    }

    throw new ConflictException('Unable to create task. Please try again.');
  }

  async deleteTask(
    userId: string,
    taskId: string,
    dto: DeleteTaskDto,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (transaction) => {
        const task = await transaction.task.findFirst({
          where: {
            id: taskId,
            column: {
              board: {
                workspace: {
                  members: {
                    some: {
                      userId,
                      role: {
                        in: [WorkspaceRole.OWNER, WorkspaceRole.MEMBER],
                      },
                    },
                  },
                },
              },
            },
          },
          select: {
            id: true,
            columnId: true,
            position: true,
            version: true,
            column: { select: { boardId: true } },
          },
        });

        if (!task) {
          throw new NotFoundException('Task not found.');
        }

        if (task.version !== dto.expectedVersion) {
          throw new ConflictException(
            'Task has been modified by another client.',
          );
        }

        const deletion = await transaction.task.deleteMany({
          where: { id: task.id, version: dto.expectedVersion },
        });

        if (deletion.count !== 1) {
          throw new ConflictException(
            'Task has been modified by another client.',
          );
        }

        const tasksToShift = await transaction.task.findMany({
          where: {
            columnId: task.columnId,
            position: { gt: task.position },
          },
          select: { id: true, position: true },
          orderBy: { position: 'asc' },
        });

        for (const taskToShift of tasksToShift) {
          await transaction.task.update({
            where: { id: taskToShift.id },
            data: { position: taskToShift.position - 1 },
          });
        }

        await this.appendBoardChange(
          transaction,
          task.column.boardId,
          task.id,
          'TASK_DELETED',
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async updateTask(userId: string, taskId: string, dto: UpdateTaskDto) {
    return this.prisma.$transaction(async (transaction) => {
      const task = await transaction.task.findFirst({
        where: {
          id: taskId,
          column: {
            board: {
              workspace: {
                members: {
                  some: {
                    userId,
                    role: { in: [WorkspaceRole.OWNER, WorkspaceRole.MEMBER] },
                  },
                },
              },
            },
          },
        },
        select: {
          id: true,
          version: true,
          column: {
            select: {
              boardId: true,
              board: { select: { workspaceId: true } },
            },
          },
        },
      });

      if (!task) {
        throw new NotFoundException('Task not found.');
      }

      if (task.version !== dto.expectedVersion) {
        throw new ConflictException(
          'Task has been modified by another client.',
        );
      }

      await this.assertWorkspaceAssignee(
        transaction,
        dto.assigneeId,
        task.column.board.workspaceId,
      );

      const update = await transaction.task.updateMany({
        where: { id: task.id, version: dto.expectedVersion },
        data: {
          title: dto.title.trim(),
          titleRevision: { increment: 1 },
          description: dto.description?.trim() || null,
          descriptionRevision: { increment: 1 },
          priority: dto.priority,
          priorityRevision: { increment: 1 },
          assigneeId: dto.assigneeId ?? null,
          assigneeRevision: { increment: 1 },
          version: { increment: 1 },
        },
      });

      if (update.count !== 1) {
        throw new ConflictException(
          'Task has been modified by another client.',
        );
      }

      const updatedTask = await transaction.task.findUniqueOrThrow({
        where: { id: task.id },
        include: { assignee: true },
      });

      await this.appendBoardChange(
        transaction,
        task.column.boardId,
        task.id,
        'TASK_UPDATED',
      );

      return mapTaskResponse(updatedTask);
    });
  }

  async editTask(userId: string, taskId: string, { changes }: EditTaskRequest) {
    const writableTask: PrismaTypes.TaskWhereInput = {
      id: taskId,
      column: {
        board: {
          workspace: {
            members: {
              some: {
                userId,
                role: { in: [WorkspaceRole.OWNER, WorkspaceRole.MEMBER] },
              },
            },
          },
        },
      },
    };

    return this.prisma.$transaction(async (transaction) => {
      const task = await transaction.task.findFirst({
        where: writableTask,
        select: {
          id: true,
          column: {
            select: { boardId: true, board: { select: { workspaceId: true } } },
          },
        },
      });

      if (!task) {
        throw new NotFoundException('Task not found.');
      }

      const { title, description, priority, assigneeId } = changes;

      if (assigneeId) {
        await this.assertWorkspaceAssignee(
          transaction,
          assigneeId.value,
          task.column.board.workspaceId,
        );
      }

      const where: PrismaTypes.TaskWhereInput = { ...writableTask };
      const data: PrismaTypes.TaskUncheckedUpdateManyInput = {
        version: { increment: 1 },
      };

      if (title) {
        where.titleRevision = title.expectedRevision;
        data.title = title.value.trim();
        data.titleRevision = { increment: 1 };
      }

      if (description) {
        where.descriptionRevision = description.expectedRevision;
        data.description = description.value?.trim() || null;
        data.descriptionRevision = { increment: 1 };
      }

      if (priority) {
        where.priorityRevision = priority.expectedRevision;
        data.priority = priority.value;
        data.priorityRevision = { increment: 1 };
      }

      if (assigneeId) {
        where.assigneeRevision = assigneeId.expectedRevision;
        data.assigneeId = assigneeId.value;
        data.assigneeRevision = { increment: 1 };
      }

      const updated = await transaction.task.updateMany({ where, data });

      if (updated.count === 0) {
        throw new ConflictException(
          'The card changed or became unavailable. Refresh it before retrying.',
        );
      }

      const saved = await transaction.task.findUniqueOrThrow({
        where: { id: task.id },
        include: { assignee: true },
      });

      await this.appendBoardChange(
        transaction,
        task.column.boardId,
        task.id,
        'TASK_UPDATED',
      );

      return mapTaskResponse(saved);
    });
  }

  async moveTask(
    userId: string,
    taskId: string,
    dto: MoveTaskDto | PlaceTaskRequest,
  ) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const movedTask = await this.prisma.$transaction(
          async (transaction) => {
            const task = await transaction.task.findFirst({
              where: {
                id: taskId,
                column: {
                  board: {
                    workspace: {
                      members: {
                        some: {
                          userId,
                          role: {
                            in: [WorkspaceRole.OWNER, WorkspaceRole.MEMBER],
                          },
                        },
                      },
                    },
                  },
                },
              },
              select: {
                id: true,
                columnId: true,
                position: true,
                version: true,
                moveRevision: true,
              },
            });

            if (!task) {
              throw new NotFoundException('Task not found.');
            }

            const receipt =
              'expectedMoveRevision' in dto && dto.operationId
                ? {
                    userId,
                    operationId: dto.operationId,
                    request: JSON.stringify({
                      taskId,
                      columnId: dto.columnId,
                      beforeTaskId: dto.beforeTaskId,
                      expectedMoveRevision: dto.expectedMoveRevision,
                    }),
                  }
                : undefined;

            if (receipt) {
              const previous = await transaction.taskMoveReceipt.findUnique({
                where: {
                  userId_operationId: {
                    userId: receipt.userId,
                    operationId: receipt.operationId,
                  },
                },
              });

              if (previous) {
                if (previous.request !== receipt.request) {
                  throw new ConflictException(
                    'This operation ID was already used for a different move.',
                  );
                }

                return JSON.parse(previous.response) as ReturnType<
                  typeof mapTaskResponse
                >;
              }
            }

            const revisionCondition =
              'expectedMoveRevision' in dto
                ? { moveRevision: dto.expectedMoveRevision }
                : { version: dto.expectedVersion };

            if (
              ('moveRevision' in revisionCondition &&
                task.moveRevision !== revisionCondition.moveRevision) ||
              ('version' in revisionCondition &&
                task.version !== revisionCondition.version)
            ) {
              throw new ConflictException(
                'Task has been modified by another client.',
              );
            }

            const destinationColumn = await transaction.column.findFirst({
              where: {
                id: dto.columnId,
                board: {
                  columns: { some: { id: task.columnId } },
                },
              },
              select: { id: true, boardId: true },
            });

            if (!destinationColumn) {
              throw new NotFoundException('Destination column not found.');
            }

            let destinationPosition: number;

            if ('beforeTaskId' in dto && dto.beforeTaskId !== null) {
              const anchor = await transaction.task.findFirst({
                where: {
                  id: dto.beforeTaskId,
                  columnId: dto.columnId,
                },
                select: { id: true, position: true },
              });

              if (!anchor || anchor.id === task.id) {
                throw new ConflictException(
                  'The destination card is unavailable. Refresh the board and choose a new placement.',
                );
              }

              const sourcePrecedesAnchor =
                task.columnId === dto.columnId &&
                task.position < anchor.position;

              destinationPosition =
                anchor.position - (sourcePrecedesAnchor ? 1 : 0);
            } else {
              const destinationTaskCount = await transaction.task.count({
                where: { columnId: dto.columnId, id: { not: task.id } },
              });

              destinationPosition =
                'position' in dto
                  ? Math.min(dto.position, destinationTaskCount)
                  : destinationTaskCount;
            }

            const claim = await transaction.task.updateMany({
              where: { id: task.id, ...revisionCondition },
              data: {
                position: -task.position - 1,
                version: { increment: 1 },
                moveRevision: { increment: 1 },
              },
            });

            if (claim.count !== 1) {
              throw new ConflictException(
                'Task has been modified by another client.',
              );
            }

            if (task.columnId === dto.columnId) {
              await this.moveWithinColumn(
                transaction,
                task,
                destinationPosition,
              );
            } else {
              await this.moveAcrossColumns(
                transaction,
                task,
                dto.columnId,
                destinationPosition,
              );
            }

            const updatedTask = await transaction.task.update({
              where: { id: task.id },
              data: {
                columnId: dto.columnId,
                position: destinationPosition,
              },
              include: { assignee: true },
            });

            const response = mapTaskResponse(updatedTask);

            await this.appendBoardChange(
              transaction,
              destinationColumn.boardId,
              task.id,
              'TASK_MOVED',
              receipt?.operationId,
            );

            if (receipt) {
              await transaction.taskMoveReceipt.create({
                data: {
                  ...receipt,
                  response: JSON.stringify(response),
                },
              });
            }

            return response;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );

        return movedTask;
      } catch (error) {
        if (!this.isRetryableOrderingConflict(error)) {
          throw error;
        }

        if (attempt === 2) {
          throw new ConflictException(
            'The board changed while moving the task. Refresh and try again.',
          );
        }
      }
    }
  }

  private async appendBoardChange(
    transaction: TransactionClient,
    boardId: string,
    taskId: string,
    kind: BoardChangeKind,
    operationId: string | null = null,
  ): Promise<void> {
    const board = await transaction.board.update({
      where: { id: boardId },
      data: { changeRevision: { increment: 1 } },
      select: { changeRevision: true },
    });

    await transaction.boardChange.create({
      data: {
        boardId,
        revision: board.changeRevision,
        kind,
        taskId,
        operationId,
      },
    });
  }

  private async moveWithinColumn(
    transaction: TransactionClient,
    task: TaskPositionSnapshot,
    destinationPosition: number,
  ): Promise<void> {
    if (task.position === destinationPosition) {
      return;
    }

    if (destinationPosition < task.position) {
      const tasksToShift = await transaction.task.findMany({
        where: {
          columnId: task.columnId,
          id: {
            not: task.id,
          },
          position: {
            gte: destinationPosition,
            lt: task.position,
          },
        },
        select: {
          id: true,
          position: true,
        },
        orderBy: {
          position: 'desc',
        },
      });

      for (const taskToShift of tasksToShift) {
        await transaction.task.update({
          where: {
            id: taskToShift.id,
          },
          data: {
            position: taskToShift.position + 1,
          },
        });
      }

      return;
    }

    const tasksToShift = await transaction.task.findMany({
      where: {
        columnId: task.columnId,
        id: {
          not: task.id,
        },
        position: {
          gt: task.position,
          lte: destinationPosition,
        },
      },
      select: {
        id: true,
        position: true,
      },
      orderBy: {
        position: 'asc',
      },
    });

    for (const taskToShift of tasksToShift) {
      await transaction.task.update({
        where: {
          id: taskToShift.id,
        },
        data: {
          position: taskToShift.position - 1,
        },
      });
    }
  }

  private async moveAcrossColumns(
    transaction: TransactionClient,
    task: TaskPositionSnapshot,
    destinationColumnId: string,
    destinationPosition: number,
  ): Promise<void> {
    const sourceTasksToShift = await transaction.task.findMany({
      where: {
        columnId: task.columnId,
        position: {
          gt: task.position,
        },
      },
      select: {
        id: true,
        position: true,
      },
      orderBy: {
        position: 'asc',
      },
    });

    for (const taskToShift of sourceTasksToShift) {
      await transaction.task.update({
        where: {
          id: taskToShift.id,
        },
        data: {
          position: taskToShift.position - 1,
        },
      });
    }

    const destinationTasksToShift = await transaction.task.findMany({
      where: {
        columnId: destinationColumnId,
        position: {
          gte: destinationPosition,
        },
      },
      select: {
        id: true,
        position: true,
      },
      orderBy: {
        position: 'desc',
      },
    });

    for (const taskToShift of destinationTasksToShift) {
      await transaction.task.update({
        where: {
          id: taskToShift.id,
        },
        data: {
          position: taskToShift.position + 1,
        },
      });
    }
  }

  private isRetryableOrderingConflict(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === 'P2002' || error.code === 'P2034')
    );
  }

  private async assertWorkspaceAssignee(
    client: Pick<TransactionClient, 'workspaceMember'>,
    assigneeId: string | null | undefined,
    workspaceId: string,
  ): Promise<void> {
    if (!assigneeId) {
      return;
    }

    const membership = await client.workspaceMember.findUnique({
      where: {
        userId_workspaceId: { userId: assigneeId, workspaceId },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new NotFoundException('Assignee not found in this workspace.');
    }
  }
}
