import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { mapBoardResponse } from './board-response.mapper';

@Injectable()
export class BoardsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(userId: string) {
    const boards = await this.prisma.$transaction(
      (transaction) =>
        transaction.board.findMany({
          where: {
            workspace: {
              members: {
                some: { userId },
              },
            },
          },
          orderBy: { position: 'asc' },
          include: {
            workspace: {
              include: {
                members: {
                  include: {
                    user: {
                      select: { id: true, displayName: true, email: true },
                    },
                  },
                },
              },
            },
            columns: {
              orderBy: { position: 'asc' },
              include: {
                tasks: {
                  orderBy: { position: 'asc' },
                  include: {
                    assignee: {
                      select: { id: true, displayName: true, email: true },
                    },
                  },
                },
              },
            },
          },
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    return boards.map(mapBoardResponse);
  }

  async findChanges(userId: string, boardId: string, after: number) {
    return this.prisma.$transaction(
      async (transaction) => {
        const board = await transaction.board.findFirst({
          where: {
            id: boardId,
            workspace: { members: { some: { userId } } },
          },
          select: { changeRevision: true },
        });

        if (!board) {
          throw new NotFoundException('Board not found.');
        }

        if (after > board.changeRevision) {
          throw new BadRequestException(
            'Cursor is ahead of the board revision.',
          );
        }

        const changes = await transaction.boardChange.findMany({
          where: { boardId, revision: { gt: after } },
          orderBy: { revision: 'asc' },
          take: 100,
          select: {
            revision: true,
            kind: true,
            taskId: true,
            operationId: true,
          },
        });

        const nextAfter = changes[changes.length - 1]?.revision ?? after;

        return {
          changes,
          nextAfter,
          hasMore: nextAfter < board.changeRevision,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async readRevision(userId: string, boardId: string): Promise<number> {
    const board = await this.prisma.board.findFirst({
      where: {
        id: boardId,
        workspace: { members: { some: { userId } } },
      },
      select: { changeRevision: true },
    });

    if (!board) {
      throw new NotFoundException('Board not found.');
    }

    return board.changeRevision;
  }
}
