import { createContext } from "react";
import type { PersistedTask } from "../../domain/task";

export type TaskEditDraft = {
  baseline: PersistedTask;
  title: string;
  description: string;
  priority: PersistedTask["priority"];
  assigneeId: string;
  isSaving: boolean;
  error?: string;
};

type TaskEditDrafts = {
  drafts: Partial<Record<string, TaskEditDraft>>;
  openDraft: (task: PersistedTask) => void;
  updateDraft: (taskId: string, changes: Partial<TaskEditDraft>) => void;
  discardDraft: (taskId: string) => void;
};

export const TaskEditDraftsContext = createContext<TaskEditDrafts | null>(null);
