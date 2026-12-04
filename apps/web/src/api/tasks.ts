import type {
  CreateTaskRequest,
  DeleteTaskRequest,
  TaskResponse,
  EditTaskRequest,
  PlaceTaskRequest,
} from "@kanban-board/contracts";
import { parseTaskResponse } from "./boards";
import { apiRequest } from "./client";
import { holdFirstMoveResponse } from "./lateMoveDemo";

const simulateLostMoveResponse =
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get("demo") ===
    "lost-move-response";

let simulatedMoveId: string | undefined;
let hiddenMoveResponses = 0;

export async function deleteTask(
  taskId: string,
  request: DeleteTaskRequest,
  token?: string | null
): Promise<void> {
  const query = new URLSearchParams({
    expectedVersion: String(request.expectedVersion),
  });

  await apiRequest(`/tasks/${taskId}?${query}`, { method: "DELETE" }, token);
}

export async function createTask(
  request: CreateTaskRequest,
  token?: string | null
): Promise<TaskResponse> {
  const response = await apiRequest(
    "/tasks",
    {
      method: "POST",
      body: JSON.stringify(request),
    },
    token
  );

  return parseTaskResponse(response);
}

export async function moveTask(
  taskId: string,
  request: PlaceTaskRequest,
  token?: string | null
): Promise<TaskResponse> {
  const response = await apiRequest(
    `/tasks/${taskId}/placement`,
    {
      method: "PATCH",
      body: JSON.stringify(request),
    },
    token
  );

  const task = parseTaskResponse(response);

  if (simulateLostMoveResponse && request.operationId) {
    simulatedMoveId ??= request.operationId;

    if (request.operationId === simulatedMoveId && hiddenMoveResponses < 2) {
      hiddenMoveResponses += 1;
      throw new TypeError("Demo: move response lost after commit.");
    }
  }

  await holdFirstMoveResponse();

  return task;
}

export async function updateTask(
  taskId: string,
  request: EditTaskRequest,
  token?: string | null
): Promise<TaskResponse> {
  const response = await apiRequest(
    `/tasks/${taskId}/fields`,
    {
      method: "PATCH",
      body: JSON.stringify(request),
    },
    token
  );

  return parseTaskResponse(response);
}
