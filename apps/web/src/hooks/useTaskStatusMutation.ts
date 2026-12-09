import type { PlaceTaskRequest } from "@kanban-board/contracts";
import { useBoardAuth } from "../providers/board-auth";
import { useQueryClient } from "@tanstack/react-query";
import { useOptimistic, useRef, useState, useTransition } from "react";
import { ApiError } from "../api/api-error";
import { moveTask } from "../api/tasks";
import type { PersistedTask, TaskStatus } from "../domain/task";
import { movePersistedTask } from "../domain/taskUtils";
import { boardsQueryKey } from "../features/boards/hooks/useBoards";

interface OptimisticTaskUpdate {
  taskId: string;
  status: TaskStatus;
  columnId: string;
  position: number;
}

type UnconfirmedMoves = Partial<
  Record<string, { title: string; request: PlaceTaskRequest }>
>;

type TaskErrors = Record<string, string | undefined>;

interface UseTaskStatusMutationResult {
  tasks: PersistedTask[];
  pendingTaskIds: ReadonlySet<string>;
  taskErrors: TaskErrors;
  unconfirmedMoves: UnconfirmedMoves;
  retryUnconfirmedMove: (taskId: string) => void;
  stopRetryingMove: (taskId: string) => void;
  changeTaskStatus: (
    taskId: string,
    nextStatus: TaskStatus,
    beforeTaskId?: string | null
  ) => void;
}

export function useTaskStatusMutation(
  initialTasks: PersistedTask[],
  columnIdsByStatus: Record<TaskStatus, string>
): UseTaskStatusMutationResult {
  const { getToken } = useBoardAuth();
  const queryClient = useQueryClient();
  const [confirmedTasks, setConfirmedTasks] =
    useState<PersistedTask[]>(initialTasks);
  const [previousInitialTasks, setPreviousInitialTasks] =
    useState(initialTasks);

  const [pendingTaskIds, setPendingTaskIds] = useState(() => new Set<string>());

  const [taskErrors, setTaskErrors] = useState<TaskErrors>({});
  const [unconfirmedMoves, setUnconfirmedMoves] = useState<UnconfirmedMoves>(
    {}
  );

  const pendingTaskIdsRef = useRef(new Set<string>());
  const [, startTransition] = useTransition();

  if (initialTasks !== previousInitialTasks) {
    setPreviousInitialTasks(initialTasks);
    setConfirmedTasks(initialTasks);
  }

  const [optimisticTasks, updateOptimisticTask] = useOptimistic(
    confirmedTasks,
    (currentTasks: PersistedTask[], update: OptimisticTaskUpdate) =>
      movePersistedTask(
        currentTasks,
        update.taskId,
        update.status,
        update.columnId,
        update.position
      )
  );

  const markTaskPending = (taskId: string) => {
    pendingTaskIdsRef.current.add(taskId);

    setPendingTaskIds(currentIds => {
      const nextIds = new Set(currentIds);
      nextIds.add(taskId);

      return nextIds;
    });
  };

  const clearTaskPending = (taskId: string) => {
    pendingTaskIdsRef.current.delete(taskId);

    setPendingTaskIds(currentIds => {
      const nextIds = new Set(currentIds);
      nextIds.delete(taskId);

      return nextIds;
    });
  };

  const changeTaskStatus = (
    taskId: string,
    nextStatus: TaskStatus,
    beforeTaskId: string | null = null
  ) => {
    const task = optimisticTasks.find(currentTask => currentTask.id === taskId);

    if (
      !task ||
      beforeTaskId === taskId ||
      pendingTaskIdsRef.current.has(taskId) ||
      unconfirmedMoves[taskId] !== undefined
    ) {
      return;
    }

    const destinationColumnId = columnIdsByStatus[nextStatus];
    const destinationTasks = optimisticTasks
      .filter(
        currentTask =>
          currentTask.columnId === destinationColumnId &&
          currentTask.id !== taskId
      )
      .sort((first, second) => first.position - second.position);

    const destinationPosition =
      beforeTaskId === null
        ? destinationTasks.length
        : destinationTasks.findIndex(task => task.id === beforeTaskId);

    if (
      destinationPosition === -1 ||
      (task.columnId === destinationColumnId &&
        task.position === destinationPosition)
    ) {
      return;
    }

    markTaskPending(taskId);
    setTaskErrors(currentErrors => ({
      ...currentErrors,
      [taskId]: undefined,
    }));

    startTransition(async () => {
      updateOptimisticTask({
        taskId,
        status: nextStatus,
        columnId: destinationColumnId,
        position: destinationPosition,
      });

      const request = {
        columnId: destinationColumnId,
        beforeTaskId,
        expectedMoveRevision: task.moveRevision,
        operationId: crypto.randomUUID(),
      };
      let retried = false;

      try {
        const token = await getToken();
        const movedTask = await moveTask(taskId, request, token).catch(
          async (error: unknown) => {
            if (
              error instanceof ApiError &&
              error.status < 500 &&
              error.status !== 408
            ) {
              throw error;
            }

            retried = true;
            return moveTask(taskId, request, token);
          }
        );

        if (retried) {
          await queryClient.invalidateQueries({ queryKey: boardsQueryKey });
          return;
        }

        setConfirmedTasks(currentTasks => {
          const confirmed = currentTasks.find(current => current.id === taskId);

          if (!confirmed || confirmed.moveRevision >= movedTask.moveRevision) {
            return currentTasks;
          }

          return movePersistedTask(
            currentTasks,
            taskId,
            nextStatus,
            movedTask.columnId,
            movedTask.position
          ).map(currentTask =>
            currentTask.id === taskId
              ? {
                  ...currentTask,
                  version: Math.max(currentTask.version, movedTask.version),
                  moveRevision: movedTask.moveRevision,
                }
              : currentTask
          );
        });
      } catch (error) {
        if (retried) {
          setUnconfirmedMoves(currentMoves => ({
            ...currentMoves,
            [taskId]: { title: task.title, request },
          }));
          return;
        }

        const conflict = error instanceof ApiError && error.status === 409;

        setTaskErrors(currentErrors => ({
          ...currentErrors,
          [taskId]: conflict
            ? "This task changed elsewhere. The board has been refreshed."
            : "Unable to update the task status. Please try again.",
        }));

        if (conflict) {
          await queryClient.invalidateQueries({ queryKey: boardsQueryKey });
        }
      } finally {
        clearTaskPending(taskId);
      }
    });
  };

  const retryUnconfirmedMove = (taskId: string) => {
    const move = unconfirmedMoves[taskId];

    if (!move || pendingTaskIdsRef.current.has(taskId)) {
      return;
    }

    markTaskPending(taskId);

    startTransition(async () => {
      try {
        await moveTask(taskId, move.request, await getToken());
        await queryClient.invalidateQueries({ queryKey: boardsQueryKey });

        setUnconfirmedMoves(currentMoves => {
          const nextMoves = { ...currentMoves };
          delete nextMoves[taskId];
          return nextMoves;
        });
      } catch {
        // Keep the original request available for another recovery attempt.
      } finally {
        clearTaskPending(taskId);
      }
    });
  };

  const stopRetryingMove = (taskId: string) => {
    if (pendingTaskIdsRef.current.has(taskId)) {
      return;
    }

    setUnconfirmedMoves(currentMoves => {
      const nextMoves = { ...currentMoves };
      delete nextMoves[taskId];
      return nextMoves;
    });
  };

  return {
    tasks: optimisticTasks,
    pendingTaskIds,
    taskErrors,
    changeTaskStatus,
    unconfirmedMoves,
    retryUnconfirmedMove,
    stopRetryingMove,
  };
}
