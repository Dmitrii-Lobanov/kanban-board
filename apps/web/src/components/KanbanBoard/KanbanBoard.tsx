import { type DragEvent, useMemo, useState } from "react";
import type { WorkspaceMemberResponse } from "@kanban-board/contracts";
import type { PersistedTask, TaskStatus } from "../../domain/task";
import { filterTasks, groupTasksByStatus } from "../../domain/taskUtils";
import { useBoards } from "../../features/boards/hooks/useBoards";
import { useCreateTaskMutation } from "../../hooks/useCreateTaskMutation";
import { useDeleteTaskMutation } from "../../hooks/useDeleteTaskMutation";
import { useTaskStatusMutation } from "../../hooks/useTaskStatusMutation";
import { useUpdateTaskMutation } from "../../hooks/useUpdateTaskMutation";
import { KanbanBoardColumn } from "../KanbanBoardColumn";
import {
  TaskEditDraftsContext,
  type TaskEditDraft,
} from "../TaskCard/taskEditDrafts";
import { TaskFilters } from "../TaskFilters";
import { RecoveredDraft } from "./RecoveredDraft";
import {
  lateMoveDemoEnabled,
  releaseLateMoveResponse,
} from "../../api/lateMoveDemo";
import styles from "./KanbanBoard.module.css";

interface ColumnConfiguration {
  status: TaskStatus;
  title: string;
}

const TASK_DRAG_DATA_TYPE = "application/x-kanban-task-id";

const columns: ColumnConfiguration[] = [
  {
    status: "todo",
    title: "Todo",
  },
  {
    status: "in-progress",
    title: "In Progress",
  },
  {
    status: "done",
    title: "Done",
  },
];

interface BoardContentProps {
  initialTasks: PersistedTask[];
  columnIdsByStatus: Record<TaskStatus, string>;
  members: WorkspaceMemberResponse[];
}

function BoardContent({
  initialTasks,
  columnIdsByStatus,
  members,
}: BoardContentProps) {
  const createTaskMutation = useCreateTaskMutation();
  const deleteTaskMutation = useDeleteTaskMutation();
  const updateTaskMutation = useUpdateTaskMutation();
  const {
    tasks,
    pendingTaskIds,
    taskErrors,
    changeTaskStatus,
    unconfirmedMoves,
    retryUnconfirmedMove,
    stopRetryingMove,
  } = useTaskStatusMutation(initialTasks, columnIdsByStatus);

  const [searchQuery, setSearchQuery] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [drafts, setDrafts] = useState<Partial<Record<string, TaskEditDraft>>>(
    {}
  );

  const draftActions = {
    drafts,
    openDraft(task: PersistedTask) {
      setDrafts(current => ({
        ...current,
        [task.id]: {
          baseline: task,
          title: task.title,
          description: task.description ?? "",
          priority: task.priority,
          assigneeId: task.assigneeId ?? "",
          isSaving: false,
        },
      }));
    },
    updateDraft(taskId: string, changes: Partial<TaskEditDraft>) {
      setDrafts(current => {
        const draft = current[taskId];
        return draft
          ? { ...current, [taskId]: { ...draft, ...changes } }
          : current;
      });
    },
    discardDraft(taskId: string) {
      setDrafts(current => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
    },
  };

  const assignees = useMemo(
    () =>
      Array.from(
        new Set([
          "Unassigned",
          ...members.map(
            member => member.displayName ?? member.email ?? "Workspace member"
          ),
        ])
      ).sort(),
    [members]
  );

  const visibleTasks = useMemo(
    () =>
      filterTasks(tasks, {
        searchQuery,
        assignee: assigneeFilter,
      }),
    [tasks, searchQuery, assigneeFilter]
  );

  const tasksByStatus = useMemo(() => {
    const groups = groupTasksByStatus(visibleTasks);

    for (const groupedTasks of Object.values(groups)) {
      groupedTasks.sort((first, second) => first.position - second.position);
    }

    return groups;
  }, [visibleTasks]);

  const handleDragStart = (event: DragEvent<HTMLElement>, taskId: string) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(TASK_DRAG_DATA_TYPE, taskId);
    event.dataTransfer.setData("text/plain", taskId);
  };

  const handleDropTask = (
    event: DragEvent<HTMLElement>,
    destinationStatus: TaskStatus,
    beforeTaskId: string | null
  ) => {
    event.preventDefault();

    const taskId =
      event.dataTransfer.getData(TASK_DRAG_DATA_TYPE) ||
      event.dataTransfer.getData("text/plain");

    if (taskId) {
      changeTaskStatus(taskId, destinationStatus, beforeTaskId);
    }
  };

  return (
    <>
      <TaskEditDraftsContext.Provider value={draftActions}>
        {lateMoveDemoEnabled && pendingTaskIds.size > 0 && (
          <div className={styles.liveStatus}>
            <span>Demo: release after the other tab moves this card.</span>{" "}
            <button type="button" onClick={releaseLateMoveResponse}>
              Release move response
            </button>
          </div>
        )}

        <TaskFilters
          searchQuery={searchQuery}
          assigneeFilter={assigneeFilter}
          assignees={assignees}
          onSearchQueryChange={setSearchQuery}
          onAssigneeFilterChange={setAssigneeFilter}
        />

        {Object.entries(unconfirmedMoves).map(([taskId, move]) =>
          move ? (
            <div key={taskId}>
              <p role="status">Couldn’t confirm the move for {move.title}.</p>
              <button
                type="button"
                disabled={pendingTaskIds.has(taskId)}
                onClick={() => retryUnconfirmedMove(taskId)}
              >
                Retry move for {move.title}
              </button>
              <button
                type="button"
                disabled={pendingTaskIds.has(taskId)}
                onClick={() => stopRetryingMove(taskId)}
              >
                Stop retrying move for {move.title}
              </button>
            </div>
          ) : null
        )}

        {Object.entries(drafts).map(([taskId, draft]) => {
          if (
            !draft ||
            draft.isSaving ||
            initialTasks.some(task => task.id === taskId)
          ) {
            return null;
          }

          return (
            <RecoveredDraft
              key={taskId}
              draft={draft}
              members={members}
              columns={columns.map(column => ({
                id: columnIdsByStatus[column.status],
                title: column.title,
              }))}
              onCreate={async request => {
                await createTaskMutation.mutateAsync(request);
              }}
              onDiscard={() => draftActions.discardDraft(taskId)}
            />
          );
        })}

        <div className={styles.board}>
          {columns.map(column => (
            <KanbanBoardColumn
              key={column.status}
              title={column.title}
              status={column.status}
              tasks={tasksByStatus[column.status]}
              pendingTaskIds={pendingTaskIds}
              taskErrors={taskErrors}
              members={members}
              onCreateTask={async request => {
                await createTaskMutation.mutateAsync({
                  ...request,
                  columnId: columnIdsByStatus[column.status],
                });
              }}
              onDeleteTask={async (taskId, expectedVersion) => {
                await deleteTaskMutation.mutateAsync({
                  taskId,
                  request: { expectedVersion },
                });
              }}
              onUpdateTask={async (taskId, request) => {
                await updateTaskMutation.mutateAsync({ taskId, request });
              }}
              onStatusChange={changeTaskStatus}
              onDragStart={handleDragStart}
              onDropTask={handleDropTask}
            />
          ))}
        </div>
      </TaskEditDraftsContext.Provider>
    </>
  );
}

export function KanbanBoard() {
  const disconnectDemoEnabled =
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("demo") ===
      "disconnect-stream";
  const [streamPaused, setStreamPaused] = useState(false);
  const { boardsQuery, liveStatus } = useBoards(
    streamPaused,
    disconnectDemoEnabled
  );

  const board = boardsQuery.data?.[0];
  const initialTasks = useMemo<PersistedTask[]>(
    () =>
      board?.columns.flatMap(column =>
        column.tasks.map(task => ({
          id: task.id,
          title: task.title,
          assignee:
            task.assignee?.displayName ?? task.assignee?.email ?? "Unassigned",
          assigneeId: task.assignee?.id ?? null,
          description: task.description,
          priority: task.priority,
          status: column.key,
          columnId: column.id,
          position: task.position,
          version: task.version,
          moveRevision: task.moveRevision,
          fieldRevisions: task.fieldRevisions,
        }))
      ) ?? [],
    [board]
  );

  if (boardsQuery.isPending) {
    return <div>Loading board…</div>;
  }

  if (boardsQuery.isError && !boardsQuery.data) {
    return <div>Failed to load the board.</div>;
  }

  if (!board) {
    return <div>No boards found.</div>;
  }

  const todoColumn = board.columns.find(column => column.key === "todo");
  const inProgressColumn = board.columns.find(
    column => column.key === "in-progress"
  );
  const doneColumn = board.columns.find(column => column.key === "done");

  if (!todoColumn || !inProgressColumn || !doneColumn) {
    return <div>Board columns are incomplete.</div>;
  }

  const columnIdsByStatus: Record<TaskStatus, string> = {
    todo: todoColumn.id,
    "in-progress": inProgressColumn.id,
    done: doneColumn.id,
  };

  return (
    <main className={styles.page}>
      <header className={styles.pageHeader}>
        <p className={styles.eyebrow}>Full-stack system design case study</p>

        <h1 className={styles.heading}>Reliable Kanban Board</h1>

        <p className={styles.description}>
          A React, TypeScript, NestJS, and PostgreSQL implementation focused on
          state consistency, optimistic updates, and concurrency.
        </p>
      </header>

      {disconnectDemoEnabled && (
        <div className={styles.liveStatus}>
          <span role="status">
            {streamPaused
              ? "Live updates paused. The board may be out of date."
              : "Live updates demo."}
          </span>{" "}
          <button
            type="button"
            onClick={() => setStreamPaused(paused => !paused)}
          >
            {streamPaused ? "Resume live updates" : "Pause live updates"}
          </button>
        </div>
      )}

      {liveStatus !== "quiet" && (
        <p className={styles.liveStatus} data-state={liveStatus} role="status">
          {liveStatus === "offline"
            ? "You’re offline. The board may be out of date."
            : liveStatus === "reconnecting"
              ? "Reconnecting to live updates. The board may be out of date."
              : "Live updates are unavailable. Reload the board to try again."}
        </p>
      )}

      <BoardContent
        initialTasks={initialTasks}
        columnIdsByStatus={columnIdsByStatus}
        members={board.members}
      />
    </main>
  );
}
