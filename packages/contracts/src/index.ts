export const COLUMN_KEYS = ["todo", "in-progress", "done"] as const;

export type ColumnKey = (typeof COLUMN_KEYS)[number];

export type WorkspaceMemberResponse = {
  id: string;
  displayName: string | null;
  email: string | null;
};

export type TaskResponse = {
  id: string;
  title: string;
  description: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH";
  position: number;
  version: number;
  fieldRevisions: TaskFieldRevisions;
  moveRevision: number;
  columnId: string;
  createdAt: string;
  updatedAt: string;
  assignee: WorkspaceMemberResponse | null;
};

export type MoveTaskRequest = {
  columnId: string;
  position: number;
  expectedVersion: number;
};

export type PlaceTaskRequest = {
  columnId: string;
  beforeTaskId: string | null;
  expectedMoveRevision: number;
  operationId?: string;
};

export type CreateTaskRequest = {
  title: string;
  columnId: string;
  description?: string;
  priority?: "LOW" | "MEDIUM" | "HIGH";
  assigneeId?: string | null;
};

export type UpdateTaskRequest = {
  title: string;
  description?: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH";
  expectedVersion: number;
  assigneeId?: string | null;
};

export type TaskEditableFields = {
  title: string;
  description: string | null;
  priority: TaskResponse["priority"];
  assigneeId: string | null;
};

export type TaskFieldRevisions = {
  [Field in keyof TaskEditableFields]: number;
};

export type TaskFieldChange<Value> = {
  value: Value;
  expectedRevision: number;
};

export type EditTaskRequest = {
  changes: {
    [Field in keyof TaskEditableFields]?: TaskFieldChange<
      TaskEditableFields[Field]
    >;
  };
};

export type DeleteTaskRequest = {
  expectedVersion: number;
};

export type ColumnResponse = {
  id: string;
  title: string;
  key: ColumnKey;
  position: number;
  boardId: string;
  createdAt: string;
  updatedAt: string;
  tasks: TaskResponse[];
};

export type BoardResponse = {
  id: string;
  title: string;
  position: number;
  workspaceId: string;
  changeRevision: number;
  createdAt: string;
  updatedAt: string;
  columns: ColumnResponse[];
  members: WorkspaceMemberResponse[];
};
