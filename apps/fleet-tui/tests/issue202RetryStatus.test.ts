// Issue #202: the TUI status line surfaces the retry attempt and live countdown.
// Non-browser: the shared label comes from the SDK's retryStatusText (production code),
// and app.ts is source-reviewed to wire it into statusLines with a per-tick re-render.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { retryStatusText, retrySecondsLeft } from "../../fleet-sdk/src/models.ts";

test("#202: the TUI status line renders the attempt and remaining seconds from SDK state", () => {
  const at = Date.now() + 8000;
  const retry = { at, attempt: 2, error: "fetch failed" };
  assert.match(retryStatusText(retry, at - 8000), /auto-retrying \(attempt 2\) in 8 s: fetch failed/);
  assert.equal(retrySecondsLeft(at, at), 0, "clamped once due");
});

test("#202: app.ts wires retryStatusText into statusLines and re-renders while a retry is pending", () => {
  const app = readFileSync(new URL("../src/app.ts", import.meta.url), "utf8");
  assert.match(app, /import \{[^}]*retryStatusText[^}]*\} from "\.\.\/\.\.\/fleet-sdk\/src\/models\.ts"/);
  assert.match(app, /s\.retry\s*\n\s*\? retryStatusText\(s\.retry, Date\.now\(\)\)/, "the status line uses the shared label with a live now()");
  // The render ticker must also run during a retry so the countdown counts down per tick.
  assert.match(app, /\(running \|\| s\.retry\) && !this\.ticker/);
});
