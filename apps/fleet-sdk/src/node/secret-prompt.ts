import { INPUT_SOCKET, requestOperatorInput } from "./operator-input-bridge.js";

export async function readHidden(prompt: string): Promise<string> {
  if (process.env[INPUT_SOCKET]) return requestOperatorInput(prompt, true);
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function")
    throw Error("A hidden terminal prompt is unavailable; use --passphrase-file or --token-file instead");
  return new Promise((resolve, reject) => {
    let value = "";
    const stdin = process.stdin;
    const finish = (error?: Error) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") return finish(new Error("Cancelled"));
        if (char === "\r" || char === "\n") return finish();
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else if (char >= " ") value += char;
      }
    };
    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}
