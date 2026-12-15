import assert from "node:assert/strict";
import { test } from "node:test";
import { addTask, boardView, column, emptyBoard, loadBoard, moveTask, removeTask, updateTask } from "../backend/board.js";

const now = 1_000;

test("column validation accepts declared columns and rejects everything else", () => {
  for (const name of ["backlog", "in-progress", "review", "done"]) assert.equal(column(name), name);
  for (const bad of [undefined, null, "", "Backlog", "done ", "todo", 3]) assert.throws(() => column(bad), /Unknown Kanban column/);
});

test("addTask defaults to backlog, validates title/notes bounds and keeps creation order data", () => {
  const board = emptyBoard();
  const task = addTask(board, { title: "  Ship bundle  ", id: "t1", now });
  assert.equal(task.title, "Ship bundle");
  assert.equal(task.column, "backlog");
  assert.equal(task.notes, "");
  assert.equal(addTask(board, { title: "x", column: "review", id: "t2", now }).column, "review");
  assert.throws(() => addTask(board, { title: "   ", id: "t3", now }), /title is required/);
  assert.throws(() => addTask(board, { title: "x".repeat(501), id: "t3", now }), /500 characters/);
  assert.throws(() => addTask(board, { title: "x", notes: "n".repeat(4001), id: "t3", now }), /4000 characters/);
  assert.equal(board.tasks.length, 2);
});

test("boardView groups tasks by column in stable creation order", () => {
  const board = emptyBoard();
  addTask(board, { title: "a", id: "t1", now: 30 });
  addTask(board, { title: "b", id: "t2", now: 10 });
  addTask(board, { title: "c", id: "t3", now: 20, column: "done" });
  const view = boardView(board);
  assert.deepEqual(view.backlog.map((t) => t.id), ["t2", "t1"]);
  assert.deepEqual(view.done.map((t) => t.id), ["t3"]);
  assert.equal(view["in-progress"].length, 0);
  assert.equal(view.review.length, 0);
});

test("moveTask changes only the column and stamps updatedAt; unknown tasks fail precisely", () => {
  const board = emptyBoard();
  addTask(board, { title: "a", id: "t1", now });
  const moved = moveTask(board, { id: "t1", column: "review", now: 2000 });
  assert.equal(moved.column, "review");
  assert.equal(moved.updatedAt, 2000);
  assert.equal(moved.createdAt, now);
  assert.throws(() => moveTask(board, { id: "missing", column: "done", now }), /Unknown Kanban task: missing/);
  assert.throws(() => moveTask(board, { id: "t1", column: "nope", now }), /Unknown Kanban column/);
});

test("updateTask edits title and notes; removeTask deletes exactly the named task", () => {
  const board = emptyBoard();
  addTask(board, { title: "a", id: "t1", now });
  addTask(board, { title: "b", id: "t2", now });
  updateTask(board, { id: "t1", title: "a2", notes: "note", now: 3000 });
  assert.equal(board.tasks[0].title, "a2");
  assert.equal(board.tasks[0].notes, "note");
  assert.equal(board.tasks[0].updatedAt, 3000);
  assert.throws(() => updateTask(board, { id: "t1", title: "", now }), /title is required/);
  removeTask(board, "t1");
  assert.deepEqual(board.tasks.map((t) => t.id), ["t2"]);
  assert.throws(() => removeTask(board, "t1"), /Unknown Kanban task: t1/);
});

test("loadBoard round-trips and rejects corrupted state", () => {
  const board = emptyBoard();
  addTask(board, { title: "a", id: "t1", now, notes: "n" });
  const restored = loadBoard(JSON.parse(JSON.stringify(board)));
  assert.deepEqual(restored, board);
  assert.deepEqual(loadBoard(undefined), emptyBoard());
  assert.deepEqual(loadBoard(null), emptyBoard());
  assert.throws(() => loadBoard({ tasks: "no" }), /expected \{ tasks: \[\.\.\.\] \}/);
  assert.throws(() => loadBoard({ tasks: [{ id: "t1", title: "a", notes: "", column: "elsewhere", createdAt: 1, updatedAt: 1 }] }), /Corrupted Kanban task entry/);
  assert.throws(() => loadBoard({ tasks: [{ id: "", title: "a", notes: "", column: "done", createdAt: 1, updatedAt: 1 }] }), /Corrupted Kanban task entry/);
  assert.throws(() => loadBoard([]), /expected \{ tasks/);
});
