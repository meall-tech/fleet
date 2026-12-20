// #175: the compiled binary inherits systemd/launchd's minimal PATH; the backend
// must adopt the user's login-shell PATH (filtered to safe absolute entries) so
// spawned job workers can find npm & friends, with a static probe as fallback.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  adoptUserShellPath,
  augmentToolPath,
  discoverToolPath,
  pathResolvesNpm,
  userShell,
} from "../src/tool-path.js";

test("adoptUserShellPath filters to absolute, existing, deduplicated dirs (#175)", async () => {
  const home = mkdtempSync(join(tmpdir(), "fleet-toolpath-"));
  const nvmBin = join(home, ".nvm", "versions", "node", "v24.22.3", "bin");
  mkdirSync(nvmBin, { recursive: true });
  writeFileSync(join(nvmBin, "npm"), "#!/bin/sh\n");
  const shellPath = `${nvmBin}:relative/entry::$nvmBin:/nonexistent:${nvmBin}:/usr/bin`;
  // Fake shell: prints a representative PATH regardless of args.
  const fakeShell = join(home, "fake-shell.sh");
  writeFileSync(fakeShell, `#!/bin/sh\nprintf %s "$FAKE_PATH"\n`);
  const execImpl = async (_file: string, args: string[], _opts?: unknown) => {
    void args;
    return { stdout: shellPath, stderr: "" };
  };
  const dirs = await adoptUserShellPath({ SHELL: fakeShell }, home, execImpl as never);
  assert.deepEqual(dirs, [nvmBin, "/usr/bin"]);
});

test("adoptUserShellPath returns null when the shell fails (#175)", async () => {
  const execImpl = async () => {
    throw Error("cannot spawn");
  };
  assert.equal(await adoptUserShellPath({}, "/nonexistent-home", execImpl as never), null);
});

test("augmentToolPath prepends additions and keeps existing PATH, idempotent (#175)", () => {
  const env: { PATH?: string } = { PATH: "/usr/bin:/bin" };
  const next = augmentToolPath(env, ["/opt/homebrew/bin"]);
  assert.equal(env.PATH, next);
  assert.equal(next, "/opt/homebrew/bin:/usr/bin:/bin");
  assert.equal(augmentToolPath(env, ["/opt/homebrew/bin"]), next);
});

test("discoverToolPath finds nvm/user bins that exist, skips absent ones (#175)", () => {
  const home = mkdtempSync(join(tmpdir(), "fleet-toolpath-"));
  const nvmBin = join(home, ".nvm", "versions", "node", "v24.22.3", "bin");
  const localBin = join(home, ".local", "bin");
  mkdirSync(nvmBin, { recursive: true });
  mkdirSync(localBin, { recursive: true });
  const dirs = discoverToolPath(home);
  assert.ok(dirs.includes(nvmBin));
  assert.ok(dirs.includes(localBin));
  assert.ok(!dirs.includes(join(home, ".cargo", "bin")));
  assert.ok(dirs.indexOf(localBin) < dirs.indexOf(nvmBin));
});

test("pathResolvesNpm finds npm on the adopted path and not on a bare one (#175)", () => {
  const home = mkdtempSync(join(tmpdir(), "fleet-toolpath-"));
  const nvmBin = join(home, ".nvm", "versions", "node", "v24.22.3", "bin");
  mkdirSync(nvmBin, { recursive: true });
  writeFileSync(join(nvmBin, "npm"), "#!/bin/sh\n");
  assert.equal(pathResolvesNpm(nvmBin), true);
  // Machine-independent "no npm" case: an empty directory on the PATH.
  const emptyBin = join(home, "empty-bin");
  mkdirSync(emptyBin, { recursive: true });
  assert.equal(pathResolvesNpm(emptyBin), false);
  assert.equal(pathResolvesNpm(`${emptyBin}:${nvmBin}`), true);
});

test("userShell prefers SHELL env, falls back by dotfile (#175)", () => {
  assert.equal(userShell({ SHELL: "/bin/zsh" }), "/bin/zsh");
  const home = mkdtempSync(join(tmpdir(), "fleet-toolpath-"));
  assert.equal(userShell({}, home), "/bin/bash");
});
