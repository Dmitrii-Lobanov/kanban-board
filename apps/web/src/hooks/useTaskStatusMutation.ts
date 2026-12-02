import { useAuth } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";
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

type TaskErrors = Record<string, string | undefined>;

interface UseTaskStatusMutationResult {
  tasks: PersistedTask[];
  pendingTaskIds: ReadonlySet<string>;
  taskErrors: TaskErrors;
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
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [confirmedTasks, setConfirmedTasks] =
    useState<PersistedTask[]>(initialTasks);

  const [pendingTaskIds, setPendingTaskIds] = useState(() => new Set<string>());

  const [taskErrors, setTaskErrors] = useState<TaskErrors>({});

  const pendingTaskIdsRef = useRef(new Set<string>());
  const [, startTransition] = useTransition();

  useEffect(() => {
    setConfirmedTasks(initialTasks);
  }, [initialTasks]);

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
      pendingTaskIdsRef.current.has(taskId)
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

        setConfirmedTasks(currentTasks =>
          movePersistedTask(
            currentTasks,
            taskId,
            nextStatus,
            movedTask.columnId,
            movedTask.position
          ).map(currentTask =>
            currentTask.id === taskId
              ? {
                  ...currentTask,
                  version: movedTask.version,
                  moveRevision: movedTask.moveRevision,
                }
              : currentTask
          )
        );
      } catch (error) {
        const conflict = error instanceof ApiError && error.status === 409;

        setTaskErrors(currentErrors => ({
          ...currentErrors,
          [taskId]: retried
            ? "Couldn't confirm whether the move was saved. Check the refreshed board before moving the card again."
            : conflict
              ? "This task changed elsewhere. The board has been refreshed."
              : "Unable to update the task status. Please try again.",
        }));

        if (retried || conflict) {
          await queryClient.invalidateQueries({ queryKey: boardsQueryKey });
        }
      } finally {
        clearTaskPending(taskId);
      }
    });
  };

  return {
    tasks: optimisticTasks,
    pendingTaskIds,
    taskErrors,
    changeTaskStatus,
  };
}
