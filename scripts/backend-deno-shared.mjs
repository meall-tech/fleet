// Shared bits for the deno-compiled fleet-backend distribution (#174), kept in
// a pure module so unit tests can exercise them without spawning deno/esbuild.
export const BINARY_BASENAME = "fleet-backend-deno";

/** rust triples accepted by `deno compile --target`. */
export const DENO_COMPILE_TARGETS = new Set([
  "x86_64-unknown-linux-gnu",
  "aarch64-unknown-linux-gnu",
  "x86_64-apple-darwin",
  "aarch64-apple-darwin",
  "x86_64-pc-windows-msvc",
]);

/** Output file name for a binary: host build has no suffix, cross builds do. */
export function binaryOutName(target) {
  if (!target) return BINARY_BASENAME;
  const parts = target.split("-");
  return `${BINARY_BASENAME}-${parts[0]}-${parts[2]}`;
}

/** The esbuild banner that supplies a createRequire-based `require` inside the
 *  bundled ESM (CJS deps like debug/express do dynamic require of node builtins). */
export const ESBUILD_BANNER =
  'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);';
