import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { defineTool, defineExtension, section } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { PackHost, PackRuntime, PackSession } from "../../../apps/fleet-sdk/src/node/pack-host.js";
import { addTask, boardView, loadBoard, moveTask, removeTask, updateTask, type Board } from "./board.js";

const boardFile = (dataDir: string) => join(dataDir, "kanban.json");

/** Load the shared board; a missing file is an empty board, corruption fails loudly. */
export async function readBoard(dataDir: string): Promise<Board> {
  try {
    return loadBoard(JSON.parse(await readFile(boardFile(dataDir), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return loadBoard(undefined);
    throw error;
  }
}

/** Atomic rewrite of the whole small board file. */
export async function writeBoard(dataDir: string, board: Board): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const temp = `${boardFile(dataDir)}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(board, null, 2), { mode: 0o600 });
  await rename(temp, boardFile(dataDir));
}

const text = (value: unknown) => ({ output: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] });

export async function register(host: PackHost, _context: Context): Promise<PackRuntime> {
  // Device-wide panel API over the shared board.
  host.router.get("/kanban/board", async (_req, res, next) => {
    try { res.json({ columns: Object.keys(boardView(await readBoard(host.dataDir))), tasks: boardView(await readBoard(host.dataDir)) }); }
    catch (error) { next(error); }
  });
  const mutate = async (req: import("express").Request, res: import("express").Response, next: import("express").NextFunction, work: (board: Board) => void) => {
    try {
      const board = await readBoard(host.dataDir);
      work(board);
      await writeBoard(host.dataDir, board);
      res.json({ tasks: boardView(board) });
    } catch (error) { next(error); }
  };
  host.router.post("/kanban/tasks", async (req, res, next) =>
    mutate(req, res, next, (board) => addTask(board, { title: req.body?.title, notes: req.body?.notes, column: req.body?.column, id: `task-${randomUUID()}`, now: Date.now() })));
  host.router.post("/kanban/tasks/:id/move", async (req, res, next) =>
    mutate(req, res, next, (board) => moveTask(board, { id: req.params.id, column: req.body?.column, now: Date.now() })));
  host.router.post("/kanban/tasks/:id/update", async (req, res, next) =>
    mutate(req, res, next, (board) => updateTask(board, { id: req.params.id, title: req.body?.title, notes: req.body?.notes, now: Date.now() })));
  host.router.delete("/kanban/tasks/:id", async (req, res, next) =>
    mutate(req, res, next, (board) => removeTask(board, req.params.id)));

  return {
    async session(_session: PackSession, _context: Context) {
      const withBoard = async (work: (board: Board) => string | unknown) => {
        const board = await readBoard(host.dataDir);
        const result = work(board);
        await writeBoard(host.dataDir, board);
        return result;
      };
      const list = defineTool({
        name: "kanban_list",
        description: "List the shared Kanban board: tasks grouped by column (backlog, in-progress, review, done). Safe replay.",
        parameters: obj({}), replay: "safe",
        execute: async () => text({ columns: boardView(await readBoard(host.dataDir)) }),
      });
      const add = defineTool({
        name: "kanban_add",
        description: "Add a task to the shared Kanban board (default column: backlog).",
        parameters: obj({ title: str(), notes: opt(str()), column: opt(str()) }), replay: "unsafe",
        execute: async (args) => text(await withBoard((board) => addTask(board, { ...args, id: `task-${randomUUID()}`, now: Date.now() }))),
      });
      const move = defineTool({
        name: "kanban_move",
        description: "Move a Kanban task to a column (backlog, in-progress, review, done).",
        parameters: obj({ id: str(), column: str() }), replay: "unsafe",
        execute: async (args) => text(await withBoard((board) => moveTask(board, { ...args, now: Date.now() }))),
      });
      const update = defineTool({
        name: "kanban_update",
        description: "Update a Kanban task title and/or notes.",
        parameters: obj({ id: str(), title: opt(str()), notes: opt(str()) }), replay: "unsafe",
        execute: async (args) => text(await withBoard((board) => updateTask(board, { ...args, now: Date.now() }))),
      });
      const remove = defineTool({
        name: "kanban_remove",
        description: "Remove a Kanban task from the shared board. This discards its record; confirm before deleting others' work.",
        parameters: obj({ id: str() }), replay: "unsafe",
        execute: async (args) => text(await withBoard((board) => { removeTask(board, args.id); return "Removed"; })),
      });
      const extension = defineExtension({
        name: "fleet.kanban",
        tools: [list, add, move, update, remove],
        sections: [section("fleet-kanban", () => "The Kanban tools mutate one shared device-wide board visible to every agent and operator. Read it with kanban_list before writing; never delete or reorder other agents' tasks without checking first.")],
      });
      return {
        extensions: [{ extension, selection: "optional" as const, title: "Kanban", description: "Shared Kanban board access for task tracking" }],
        readOnlyTools: ["kanban_list"],
      };
    },
    async quiesce() {},
    async dispose() {},
  };
}
