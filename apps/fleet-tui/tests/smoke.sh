#!/usr/bin/env bash
 # Drive Fleet TUI in tmux against a live device and grep the screen.
 #   tests/smoke.sh faux       boot a faux-provider Fleet backend
 #   tests/smoke.sh <device>   a device from the Fleet registry with its real model (e.g. mac-mini)
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET=${1:-faux}
S="fleet-smoke-$$"
TMP=$(mktemp -d /tmp/fleet-smoke.XXXXXX)
BACKEND_PID=""
cleanup() {
  tmux kill-session -t "$S" 2>/dev/null || true
  [ -n "$BACKEND_PID" ] && kill "$BACKEND_PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

pass() { echo "PASS $*"; }
screen() { tmux capture-pane -t "$S" -p -J -S -400; }
wait_for() { # pattern [seconds]
  local end=$((SECONDS + ${2:-30}))
  while ((SECONDS < end)); do
    screen | grep -Eq -- "$1" && return 0
    sleep 0.3
  done
  echo "FAIL: timed out waiting for /$1/"
  screen | tail -40
  exit 1
}
send() { tmux send-keys -t "$S" -l -- "$1"; tmux send-keys -t "$S" Enter; }
tui() { # args...
  tmux kill-session -t "$S" 2>/dev/null || true
  local isolate=""
  if [ "$TARGET" = "faux" ]; then isolate="FLEET_HOME='$TMP/client-home' FLEET_NETWORK_FILE='$TMP/network.yaml'"; fi
  tmux new-session -d -s "$S" -x 120 -y 40 "$isolate NODE_NO_WARNINGS=1 npx tsx src/main.ts $*; sleep 600"
}
reattach_ref() { screen | grep -Eo '\./fleet tui [^ ].*' | tail -1 | sed 's#^\./fleet tui ##'; }

if [ "$TARGET" = "faux" ]; then
  PORT=$(node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')
  TOKEN=$(openssl rand -hex 24)
  mkdir -p "$TMP/home" "$TMP/work/project"
  printf 'devices: {}\n' > "$TMP/network.yaml"
(cd ../fleet-backend && exec env FLEET_HOME="$TMP/home" FLEET_DATA_DIR="$TMP/home/data" FLEET_NETWORK_FILE="$TMP/network.yaml" FLEET_ENV_FILE="$TMP/home/none.env" FLEET_TOKEN="$TOKEN" FLEET_PROVIDER=faux \
    FLEET_START_DIRS="$TMP/work" FLEET_DEVICE_NAME=faux-smoke node --import tsx src/main.ts --port "$PORT" --host 127.0.0.1 >"$TMP/backend.log" 2>&1) &
  BACKEND_PID=$!
  for _ in $(seq 1 100); do curl -sf "http://127.0.0.1:$PORT/healthz" >/dev/null && break; sleep 0.1; done
  sleep 0.5
  (cd ../fleet-backend && npm run pack:proactive >/dev/null)
  FLEET_TITLE_FIXTURE="$TMP/title-fixture.zip" FLEET_SMOKE_URL="http://127.0.0.1:$PORT" FLEET_SMOKE_TOKEN="$TOKEN" npx tsx -e 'import { readFile } from "node:fs/promises"; import { DpiClient } from "../fleet-sdk/src/client.ts"; void (async () => { const client = new DpiClient(process.env.FLEET_SMOKE_URL!, process.env.FLEET_SMOKE_TOKEN!); await client.installPack(new Uint8Array(await readFile("../../dist/fleet-proactive-ops.zip"))); await client.activatePack("fleet-proactive-ops"); })();'
  (cd ../fleet-backend && npx tsx scripts/build-pack.ts tests/fixtures/subagent-title --out "$TMP/title-fixture.zip" >/dev/null)
  FLEET_TITLE_FIXTURE="$TMP/title-fixture.zip" FLEET_SMOKE_URL="http://127.0.0.1:$PORT" FLEET_SMOKE_TOKEN="$TOKEN" npx tsx -e 'import { readFile } from "node:fs/promises"; import { DpiClient } from "../fleet-sdk/src/client.ts"; void (async () => { const c = new DpiClient(process.env.FLEET_SMOKE_URL!, process.env.FLEET_SMOKE_TOKEN!); await c.installPack(new Uint8Array(await readFile(process.env.FLEET_TITLE_FIXTURE!))); await c.activatePack("title-smoke-fixture"); })();'
  CONNECT="--url http://127.0.0.1:$PORT --token $TOKEN"
  tui "$CONNECT --new smoke --cwd $TMP/work/project"
  wait_for "● live" 20
  pass "connected to a faux device"

  send "job: title-smoke wait"
  wait_for "completed" 60
  send "/agents"
  wait_for "Reviewer title proof" 15
  pass "real SDK subagent title appears in actual TUI agent picker"
  tmux send-keys -t "$S" Down
  sleep 0.5
  tmux send-keys -t "$S" Enter
  sleep 1
  send "/name Operator reviewer"
  wait_for "Agent renamed to Operator reviewer" 10
  send "/agents"
  wait_for "Operator reviewer" 10
  tmux send-keys -t "$S" Escape
  sleep 0.3
  tmux send-keys -t "$S" C-c
  sleep 1
  REF=$(reattach_ref | sed "s/<token>/$TOKEN/")
  tui "$REF"
  wait_for "● live" 20
  send "/agents"
  wait_for "Operator reviewer" 10
  pass "operator rename survives actual TUI reattach"
  tmux send-keys -t "$S" Down
  sleep 0.5
  tmux send-keys -t "$S" Enter
  sleep 1
  screen | grep -q 'subagent ↳ Subagent #'
  pass "untitled subagent fallback navigation"
  send "/agents"
  sleep 0.5
  tmux send-keys -t "$S" Up Up
  sleep 0.5
  tmux send-keys -t "$S" Enter
  sleep 1
  screen | grep -q 'agent Main'
  pass "root fallback navigation"

  send "/packs"
  wait_for "core active Fleet Proactive Ops" 10
  tmux send-keys -t "$S" Escape
  sleep 0.3
  send "/packs disable fleet-proactive-ops"
  wait_for "Fleet Proactive Ops: core deactivated" 10
  send "/packs enable fleet-proactive-ops"
  wait_for "Fleet Proactive Ops: core activated" 10
  pass "core pack activation and dependency-safe toggles"
  sleep 0.3
  send "/extend"
  wait_for "jev-damage-control" 5
  tmux send-keys -t "$S" Escape
  sleep 0.3
  send "/packs enable fleet-agent-safety"
  sleep 0.5
  send "/extend disable system-prompts"
  sleep 0.5
  send "/packs"
  wait_for "partial Fleet Agent Safety" 10
  tmux send-keys -t "$S" Escape
  sleep 0.3
  send "/packs enable fleet-agent-safety"
  sleep 0.5
  send "/packs"
  wait_for "agent active Fleet Agent Safety" 10
  tmux send-keys -t "$S" Escape
  sleep 0.3
  send "/packs disable fleet-agent-safety"
  sleep 0.5
  pass "/packs toggle bundles; /extend edits individual extensions"
  send "/jobs"
  wait_for "workspace-snapshot" 10
  tmux send-keys -t "$S" Escape
  sleep 0.3
  send "/jobs run workspace-snapshot"
  sleep 0.5
  send "/tasks"
  wait_for "demo.job.workspace-snapshot" 10
  tmux send-keys -t "$S" Escape
  sleep 0.3
  send "/readonly on"
  wait_for "Read-only on" 10
  send "/tools"
  wait_for "filtered" 10
  tmux send-keys -t "$S" Escape
  sleep 0.3
  send "/readonly off"
  wait_for "Read-only off" 10
  pass "core tools and jobs work with optional Safety extensions disabled"

  send "hello smoke"
  wait_for "Echo: hello smoke"
  pass "a prompt streams an answer"

  send "!sleep 4; echo BASE"
  wait_for "working…" 10
  send "steer this"
  wait_for "↪ steer: steer this" 5
  wait_for "Echo: steer this" 20
  pass "a steer while busy shows in the queue, then lands after the tool round"

  send "!sleep 30"
  wait_for "working…" 10
  sleep 1
  tmux send-keys -t "$S" Escape
  wait_for "Interrupted" 10
  wait_for "aborted" 10
  pass "Esc aborts the running tool"

  send "/fork smoke-fork"
  wait_for "⑂ smoke-fork" 10
  pass "/fork switches to the new agent"

  tmux send-keys -t "$S" C-c
  wait_for "Reattach:" 10
  REF=$(reattach_ref | sed "s/<token>/$TOKEN/")
  case "$REF" in *"-s smoke -a smoke-fork"*) ;; *) echo "FAIL: reattach hint should use names, got: $REF"; exit 1 ;; esac
  pass "Ctrl+C exits with a reattach hint by name (-s smoke -a smoke-fork)"
  tui "$REF"
  wait_for "⑂ smoke-fork" 20
  wait_for "Echo: hello smoke" 10
  pass "reattaching shows the agent's history"
  echo "ALL TUI SMOKE CHECKS PASSED (faux)"
  exit 0
fi

# ------------------------------------------------------------------ real device, real model
NAME="smoke-$(date +%H%M%S)"
tui "$TARGET --new $NAME"
wait_for "● live" 30
pass "connected to $TARGET"

send "Reply with exactly: SMOKE OK"
wait_for "^ *SMOKE OK *$" 120
pass "a real-model answer on $TARGET"

# Streaming: the answer grows across screen captures while the agent works.
send "Count from 1 to 60, one number per line, nothing else."
wait_for "working…" 30
counts=()
for _ in $(seq 1 80); do
  n=$(screen | grep -Ec '^ *[0-9]+ *$' || true)
  counts+=("$n")
  screen | grep -q "working…" || break
  sleep 0.25
done
distinct=$(printf '%s\n' "${counts[@]}" | sort -un | wc -l | tr -d ' ')
[ "$distinct" -ge 3 ] || { echo "FAIL: no incremental streaming (${counts[*]})"; exit 1; }
pass "tokens stream into the transcript ($distinct distinct line counts while working)"

send "Run this bash command exactly once: sleep 15; echo TUI_REATTACH_OK. After it finishes reply with: reattached."
wait_for "sleep 15" 90
wait_for "working…" 10
tmux send-keys -t "$S" C-c
wait_for "Reattach:" 10
REF=$(reattach_ref)
case "$REF" in "$TARGET:$NAME:main") ;; *) echo "FAIL: reattach hint should be $TARGET:$NAME:main, got: $REF"; exit 1 ;; esac
pass "exited mid-tool; hint reattaches by name ($REF)"
sleep 20
tui "$REF"
wait_for "TUI_REATTACH_OK" 60
pass "reattaching shows the completed tool result"
SID=$(echo "$REF" | cut -d: -f2)
curl -sf -X DELETE "http://localhost:4781/api/devices/$TARGET/v1/sessions/$SID" >/dev/null && echo "archived $NAME via the hub" || true
echo "ALL TUI SMOKE CHECKS PASSED ($TARGET)"
