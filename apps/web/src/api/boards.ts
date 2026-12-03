import { apiRequest } from "./client";
import type { BoardDto, ColumnDto, ColumnKey, TaskDto } from "./boards.types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(record: Record<string, unknown>, field: string): string {
  const value = record[field];

  if (typeof value !== "string") {
    throw new Error(`Invalid boards response: ${field} must be a string.`);
  }

  return value;
}

function readNumber(record: Record<string, unknown>, field: string): number {
  const value = record[field];

  if (typeof value !== "number") {
    throw new Error(`Invalid boards response: ${field} must be a number.`);
  }

  return value;
}

function readRevision(record: Record<string, unknown>, field: string): number {
  const revision = readNumber(record, field);

  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new Error(
      `Invalid boards response: ${field} must be a positive integer.`
    );
  }

  return revision;
}

function parseColumnKey(value: unknown): ColumnKey {
  switch (value) {
    case "todo":
    case "in-progress":
    case "done":
      return value;
    default:
      throw new Error("Invalid boards response: unsupported column key.");
  }
}

function parsePriority(value: unknown): TaskDto["priority"] {
  switch (value) {
    case "LOW":
    case "MEDIUM":
    case "HIGH":
      return value;
    default:
      throw new Error("Invalid boards response: unsupported task priority.");
  }
}

function parseMember(value: unknown) {
  if (!isRecord(value)) {
    throw new Error("Invalid boards response: member must be an object.");
  }

  const displayName = value.displayName;
  const email = value.email;

  if (displayName !== null && typeof displayName !== "string") {
    throw new Error("Invalid boards response: invalid member display name.");
  }

  if (email !== null && typeof email !== "string") {
    throw new Error("Invalid boards response: invalid member email.");
  }

  return { id: readString(value, "id"), displayName, email };
}

export function parseTaskResponse(value: unknown): TaskDto {
  if (!isRecord(value)) {
    throw new Error("Invalid boards response: task must be an object.");
  }

  const description = value.description;
  const assignee = value.assignee;

  if (description !== null && typeof description !== "string") {
    throw new Error(
      "Invalid boards response: description must be a string or null."
    );
  }

  const fieldRevisions = value.fieldRevisions;

  if (!isRecord(fieldRevisions)) {
    throw new Error(
      "Invalid boards response: fieldRevisions must be an object."
    );
  }

  return {
    id: readString(value, "id"),
    title: readString(value, "title"),
    description,
    priority: parsePriority(value.priority),
    position: readNumber(value, "position"),
    version: readNumber(value, "version"),
    fieldRevisions: {
      title: readRevision(fieldRevisions, "title"),
      description: readRevision(fieldRevisions, "description"),
      priority: readRevision(fieldRevisions, "priority"),
      assigneeId: readRevision(fieldRevisions, "assigneeId"),
    },
    moveRevision: readRevision(value, "moveRevision"),
    columnId: readString(value, "columnId"),
    createdAt: readString(value, "createdAt"),
    updatedAt: readString(value, "updatedAt"),
    assignee: assignee === null ? null : parseMember(assignee),
  };
}

function parseColumn(value: unknown): ColumnDto {
  if (!isRecord(value) || !Array.isArray(value.tasks)) {
    throw new Error("Invalid boards response: column must contain tasks.");
  }

  return {
    id: readString(value, "id"),
    title: readString(value, "title"),
    key: parseColumnKey(value.key),
    position: readNumber(value, "position"),
    boardId: readString(value, "boardId"),
    createdAt: readString(value, "createdAt"),
    updatedAt: readString(value, "updatedAt"),
    tasks: value.tasks.map(parseTaskResponse),
  };
}

function parseBoard(value: unknown): BoardDto {
  if (
    !isRecord(value) ||
    !Array.isArray(value.columns) ||
    !Array.isArray(value.members)
  ) {
    throw new Error("Invalid boards response: board must contain columns.");
  }

  return {
    id: readString(value, "id"),
    title: readString(value, "title"),
    position: readNumber(value, "position"),
    workspaceId: readString(value, "workspaceId"),
    changeRevision: readNumber(value, "changeRevision"),
    createdAt: readString(value, "createdAt"),
    updatedAt: readString(value, "updatedAt"),
    members: value.members.map(parseMember),
    columns: value.columns.map(parseColumn),
  };
}

export async function getBoards(token?: string | null): Promise<BoardDto[]> {
  const response = await apiRequest("/boards", undefined, token);

  if (!Array.isArray(response)) {
    throw new Error("Invalid boards response: expected an array.");
  }

  return response.map(parseBoard);
}

export async function hasBoardChanges(
  boardId: string,
  after: number,
  token: string | null,
  signal: AbortSignal
): Promise<boolean> {
  const response = await apiRequest(
    `/boards/${encodeURIComponent(boardId)}/changes?after=${after}`,
    { signal },
    token
  );

  if (!isRecord(response) || !Array.isArray(response.changes)) {
    throw new Error("Invalid board changes response.");
  }

  return response.changes.length > 0;
}
