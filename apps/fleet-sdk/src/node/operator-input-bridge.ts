import { randomBytes } from "node:crypto";
import { chmod, mkdir, unlink } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import { join } from "node:path";

export const INPUT_SOCKET = "FLEET_OPERATOR_INPUT_SOCKET";
export const INPUT_TOKEN = "FLEET_OPERATOR_INPUT_TOKEN";

/** The reply stays in this process and the requesting child; it is never a log or checkpoint. */
export async function requestOperatorInput(prompt: string, secret = true): Promise<string> {
  const path = process.env[INPUT_SOCKET], token = process.env[INPUT_TOKEN];
  if (!path || !token) throw Error("No operator-input bridge is available.");
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    socket.setEncoding("utf8");
    let body = "", complete = false;
    socket.on("connect", () => socket.write(JSON.stringify({ token, prompt, secret }) + "\n"));
    socket.on("data", chunk => {
      body += chunk.toString("utf8");
      if (body.length > 262144) { socket.destroy(); reject(Error("Operator reply exceeds the limit.")); return; }
      if (!body.includes("\n")) return;
      complete = true;
      try {
        const reply = JSON.parse(body.slice(0, body.indexOf("\n")));
        if (typeof reply.value !== "string") reject(Error("Operator input was cancelled or interrupted."));
        else resolve(reply.value);
      } catch { reject(Error("Invalid operator-input reply.")); }
      socket.destroy();
    });
    socket.on("error", () => reject(Error("Operator-input bridge is unavailable.")));
    socket.on("close", () => { if (!complete) reject(Error("Operator-input bridge closed before a reply.")); });
  });
}

export async function createOperatorInputBridge(options: {
  directory: string;
  ask(prompt: string, secret: boolean, signal: AbortSignal): Promise<string>;
  signal?: AbortSignal;
}): Promise<{ env: Record<string, string>; close(): Promise<void> }> {
  if (options.signal?.aborted) throw Error("Operator-input bridge was cancelled.");
  await mkdir(options.directory, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString("hex");
  const path = join(options.directory, `input-${randomBytes(6).toString("hex")}.sock`);
  if (Buffer.byteLength(path) > 100) throw Error("Operator-input socket directory path is too long.");
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    const requestController = new AbortController();
    socket.once("close", () => requestController.abort());
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let request = "", admitted = false;
    socket.on("data", chunk => {
      if (admitted) return;
      request += chunk.toString("utf8");
      if (request.length > 16384) { socket.destroy(); return; }
      if (!request.includes("\n")) return;
      admitted = true;
      void (async () => {
        try {
          const input = JSON.parse(request.slice(0, request.indexOf("\n")));
          request = "";
          if (input.token !== token || typeof input.prompt !== "string" || !input.prompt || input.prompt.length > 4096 || typeof input.secret !== "boolean") throw Error("Invalid input request.");
          const value = await options.ask(input.prompt, input.secret, requestController.signal);
          if (typeof value !== "string" || value.length > 65536) throw Error("Invalid input reply.");
          if (!socket.destroyed) socket.end(JSON.stringify({ value }) + "\n");
        } catch { if (!socket.destroyed) socket.end('{"cancelled":true}\n'); }
      })();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => { server.off("error", reject); resolve(); });
  });
  await chmod(path, 0o600);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    options.signal?.removeEventListener("abort", abort);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    try { await unlink(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  };
  const abort = () => { void close().catch(() => {}); };
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) { await close(); throw Error("Operator-input bridge was cancelled."); }
  return { env: { [INPUT_SOCKET]: path, [INPUT_TOKEN]: token }, close };
}
