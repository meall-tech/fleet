/** Pure shared Kanban board model. Persisted as one JSON file in pack-private storage. */

export const COLUMNS = ["backlog", "in-progress", "review", "done"] as const;
export type Column = (typeof COLUMNS)[number];

export type KanbanTask = {
  id: string;
  title: string;
  notes: string;
  column: Column;
  createdAt: number;
  updatedAt: number;
};

export type Board = { tasks: KanbanTask[] };

export const emptyBoard = (): Board => ({ tasks: [] });

const isColumn = (value: unknown): value is Column => COLUMNS.includes(value as Column);

export const column = (value: unknown): Column => {
  if (!isColumn(value)) throw new Error(`Unknown Kanban column: ${String(value)}. Use one of: ${COLUMNS.join(", ")}`);
  return value;
};

export function loadBoard(value: unknown): Board {
  if (value === undefined || value === null) return emptyBoard();
  if (typeof value !== "object" || Array.isArray(value) || !(value as Board).tasks || !Array.isArray((value as Board).tasks))
    throw new Error("Corrupted Kanban board state; expected { tasks: [...] }");
  const tasks: KanbanTask[] = [];
  for (const raw of (value as Board).tasks) {
    if (typeof raw !== "object" || raw === null) throw new Error("Corrupted Kanban task entry");
    const task = raw as Record<string, unknown>;
    if (typeof task.id !== "string" || !task.id || typeof task.title !== "string" || !task.title ||
      typeof task.notes !== "string" || !isColumn(task.column) ||
      typeof task.createdAt !== "number" || typeof task.updatedAt !== "number")
      throw new Error("Corrupted Kanban task entry");
    tasks.push({ id: task.id, title: task.title, notes: task.notes, column: task.column, createdAt: task.createdAt, updatedAt: task.updatedAt });
  }
  return { tasks };
}

const title = (value: unknown): string => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new Error("Kanban task title is required");
  if (text.length > 500) throw new Error("Kanban task title exceeds 500 characters");
  return text;
};

const notes = (value: unknown): string => {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > 4000) throw new Error("Kanban task notes exceed 4000 characters");
  return text;
};

/** Sorted board view: tasks grouped by column in stable creation order. */
export function boardView(board: Board): Record<Column, KanbanTask[]> {
  const view = Object.fromEntries(COLUMNS.map((name) => [name, []])) as Record<Column, KanbanTask[]>;
  for (const task of [...board.tasks].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)))
    view[task.column].push(task);
  return view;
}

export function addTask(board: Board, input: { title: unknown; notes?: unknown; column?: unknown; id: string; now: number }): KanbanTask {
  const task: KanbanTask = {
    id: input.id,
    title: title(input.title),
    notes: notes(input.notes),
    column: input.column === undefined ? "backlog" : column(input.column),
    createdAt: input.now,
    updatedAt: input.now,
  };
  board.tasks.push(task);
  return task;
}

const find = (board: Board, id: unknown): KanbanTask => {
  if (typeof id !== "string" || !id) throw new Error("Kanban task id is required");
  const task = board.tasks.find((item) => item.id === id);
  if (!task) throw new Error(`Unknown Kanban task: ${id}`);
  return task;
};

export function moveTask(board: Board, input: { id: unknown; column: unknown; now: number }): KanbanTask {
  const task = find(board, input.id);
  const target = column(input.column);
  task.column = target;
  task.updatedAt = input.now;
  return task;
}

export function updateTask(board: Board, input: { id: unknown; title?: unknown; notes?: unknown; now: number }): KanbanTask {
  const task = find(board, input.id);
  if (input.title !== undefined) task.title = title(input.title);
  if (input.notes !== undefined) task.notes = notes(input.notes);
  task.updatedAt = input.now;
  return task;
}

export function removeTask(board: Board, id: unknown): void {
  const task = find(board, id);
  board.tasks.splice(board.tasks.indexOf(task), 1);
}
