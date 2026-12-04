import { type FormEvent, useState } from "react";
import type {
  CreateTaskRequest,
  WorkspaceMemberResponse,
} from "@kanban-board/contracts";
import { TaskDetailSelects } from "../SelectControl/TaskDetailSelects";
import type { TaskEditDraft } from "../TaskCard/taskEditDrafts";
import styles from "./KanbanBoard.module.css";

interface RecoveredDraftProps {
  draft: TaskEditDraft;
  members: WorkspaceMemberResponse[];
  columns: { id: string; title: string }[];
  onCreate: (request: CreateTaskRequest) => Promise<void>;
  onDiscard: () => void;
}

export function RecoveredDraft({
  draft,
  members,
  columns,
  onCreate,
  onDiscard,
}: RecoveredDraftProps) {
  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [title, setTitle] = useState(draft.title);
  const [description, setDescription] = useState(draft.description);
  const [priority, setPriority] = useState(draft.priority);
  const [assigneeId, setAssigneeId] = useState("");
  const [columnId, setColumnId] = useState(columns[0]?.id ?? "");
  const [copyStatus, setCopyStatus] = useState("");
  const [createError, setCreateError] = useState("");

  const assignee = members.find(member => member.id === draft.assigneeId);

  const startCreating = () => {
    setTitle(draft.title);
    setDescription(draft.description);
    setPriority(draft.priority);
    setAssigneeId(assignee?.id ?? "");
    setColumnId(columns[0]?.id ?? "");
    setCreateError("");
    setCopyStatus("");
    setIsCreating(true);
  };

  const copyDraft = async () => {
    try {
      await navigator.clipboard.writeText(
        [draft.title, draft.description].filter(Boolean).join("\n\n")
      );
      setCopyStatus("Draft copied.");
    } catch {
      setCopyStatus("Couldn’t copy automatically. Select and copy the text.");
    }
  };

  const createCard = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSaving) {
      return;
    }

    if (!title.trim() || !columns.some(column => column.id === columnId)) {
      setCreateError("Enter a card title and choose a column.");
      return;
    }

    setIsSaving(true);
    setCreateError("");

    try {
      await onCreate({
        title: title.trim(),
        description: description.trim() || undefined,
        priority,
        columnId,
        assigneeId: members.some(member => member.id === assigneeId)
          ? assigneeId
          : null,
      });
      onDiscard();
    } catch {
      setCreateError(
        "Couldn’t confirm creation. Check the board before trying again."
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className={styles.recoveredDraft} aria-label="Unsaved draft">
      <div>
        <h2>Recovered draft</h2>
        <p className={styles.draftNotice} role="status">
          <strong>{draft.baseline.title}</strong> was removed from the board.
          You can copy your changes or use them to create a new card.
        </p>
      </div>

      <form className={styles.draftForm} onSubmit={createCard}>
        <label className={styles.draftField}>
          Draft title
          <input
            value={isCreating ? title : draft.title}
            readOnly={!isCreating}
            disabled={isSaving}
            maxLength={200}
            onChange={event => setTitle(event.target.value)}
          />
        </label>

        <label className={styles.draftField}>
          Draft description
          <textarea
            value={isCreating ? description : draft.description}
            readOnly={!isCreating}
            disabled={isSaving}
            rows={3}
            maxLength={2000}
            onChange={event => setDescription(event.target.value)}
          />
        </label>

        {isCreating ? (
          <>
            <label className={styles.draftField}>
              Column
              <select
                value={columnId}
                disabled={isSaving}
                onChange={event => setColumnId(event.target.value)}
              >
                {columns.map(column => (
                  <option key={column.id} value={column.id}>
                    {column.title}
                  </option>
                ))}
              </select>
            </label>

            <TaskDetailSelects
              priority={priority}
              assigneeId={assigneeId}
              members={members}
              disabled={isSaving}
              onPriorityChange={setPriority}
              onAssigneeChange={setAssigneeId}
            />

            <div className={styles.draftFooter}>
              <button type="submit" disabled={isSaving}>
                {isSaving ? "Creating…" : "Create card"}
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setIsCreating(false)}
              >
                Cancel
              </button>
            </div>

            {createError && <p role="alert">{createError}</p>}
          </>
        ) : (
          <div className={styles.draftFooter}>
            <p>
              <strong>Priority:</strong> {draft.priority} ·{" "}
              <strong>Assignee:</strong>{" "}
              {assignee?.displayName || assignee?.email || "Unassigned"}
            </p>
            <div className={styles.draftActions}>
              <button type="button" onClick={copyDraft}>
                Copy draft
              </button>
              <button type="button" onClick={startCreating}>
                Create new card
              </button>
              <button type="button" onClick={onDiscard}>
                Discard draft
              </button>
            </div>
          </div>
        )}
      </form>

      {copyStatus && (
        <p className={styles.draftNotice} role="status">
          {copyStatus}
        </p>
      )}
    </section>
  );
}
