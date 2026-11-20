# Reviewed packs and artifacts: TUI smoke

Run only after the integration owner has completed the backend/SDK cutover. These commands are instructions, not recorded passing checks.

From `apps/fleet-tui`:

```sh
npm run check
npm test
bash tests/smoke.sh faux
```

The faux smoke allocates its own port, backend data/home, TUI registry/home, empty network config and token under a temporary directory. It does not use the daily installation. It requires tmux, curl, OpenSSL and installed workspace dependencies; it builds the proof pack in this worktree. The smoke covers generic `/packs`, `/extend`, `/jobs`, ordinary streaming and reattachment. Never substitute the live installation's home, config or token.

## Visual artifacts

Against an explicitly isolated core with a disposable session:

1. Publish a PNG, JPEG, GIF, WebP and AVIF with `publish_artifact`; have the agent include `![capture](fleet-artifact:ID)` in its answer. Also send a wire image and obtain a tool result containing an image. Confirm user, matched tool and orphan-result images survive transcript rendering. Native PNGs use pi-tui's `Image`; other common rasters use real sharp conversion to PNG (animated formats use the first frame).
2. On a Kitty-graphics terminal, confirm previews appear, retain their placement on streaming redraws, resize and scroll without repeated image identities. Attach another agent/core while a preview is downloading: old work must abort and cannot replace the new agent's preview.
3. Repeat in a terminal without Kitty graphics, including a typical tmux session without graphics passthrough. Expect an explicit inline-unavailable message, not an empty image or claimed successful preview. pi-tui intentionally disables iTerm2 graphics in its alternate-screen renderer, so iTerm2-only terminals also fall back to text.
4. Run `/artifact save ID` or `/artifact save fleet-artifact:ID`. Inspect the reported local file: bytes/hash must match, directory mode is 0700 and file mode is 0600. `/artifact open ID` downloads the same authenticated bytes before invoking the platform opener with a local filename and no shell. No token-bearing or unauthenticated remote URL is passed to an external viewer. Saved files intentionally remain for the operator; remove their reported temporary directories when finished.
5. Publish SVG/HTML, video/PDF/audio, an over-12-MiB image, or a raster over 24 million pixels. Non-raster documents offer save/open, never terminal inline execution. Large or invalid images show honest preview failures. Preview output is at most 1600×1200, cached image memory is capped at 32 MiB/48 entries, automatic work is capped at 96 previews per attachment with concurrency two. Eviction/work limits are explicit. Explicit save has a 512-MiB bound and streams to disk.

## Operator pack review

Stage a disposable candidate using the backend authoring workflow on that isolated core:

1. `/pack-review` and `/pack-review list` show core-wide persisted proposals (including the original target of inherited/forked transcript references). `/pack-review info ID` displays exact version, all 64 SHA-256 digits, archive size, string target agent/session, activation/extension selection, compatibility/dependencies, declared access, and separate static/runtime results. Use arrows, Home/End or Page Up/Down to inspect the full wrapped report in a narrow terminal. Candidate stdout/stderr is labeled untrusted and terminal controls are escaped. A runtime `not-run` result is never labeled passed.
2. `/pack-review approve ID` and approval with a different hash must fail without sending a decision. `/pack-review approve ID EXACT_SHA256 [note]` sends the explicit bound hash. `/pack-review decline ID [note]` persists a decline. Reattach/restart the isolated core and verify status/note or application failure persists. Operator decisions use global routes, never the currently selected fork as a replacement target.
3. Drain a candidate while it has recoverable work. `/packs` and `/extend` must show draining; enabling or starting `/jobs run ID` is refused while read/decision recovery remains available. Compatible generic pack members remain grouped by their declared ownership, not hard-coded pack names.
