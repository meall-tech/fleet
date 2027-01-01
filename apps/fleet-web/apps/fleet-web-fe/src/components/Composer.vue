<script setup lang="ts">
import { composerAction } from "./composerAction";
import { fitComposer } from "./composerFit";
import FleetButton from "../design/Button.vue";
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from "vue";
import { Minimize2, Maximize2, ArrowUp, Clock3, Octagon, X } from "@lucide/vue";
import type { WhenBusy } from "@sdk/api";
import { newId } from "../client/ids";
import {
  attempt,
  autoSubscribeSelectedThread,
} from "../client/store";
import { useChat } from "../client/chat";
import { buildCommands, parseCommand, type SlashCommand } from "../client/commands";

// This composer acts on its panel's conversation (dock) or the selection (classic).
const { agentHandle, agentState, busy, interrupt, interrupting, online, sessionHandle, draft, target: selected } = useChat();
const commands = buildCommands(useChat());

const editorId = `message-editor-${useId()}`;
const toolbar = ref<HTMLElement>();
let fitObserver: ResizeObserver;
let fitMutation: MutationObserver;
const mode = ref<WhenBusy>("followUp");
const pending = ref(false);
const action = computed(() => composerAction({ draft: draft.value, busy: busy.value, pending: pending.value, interrupting: interrupting.value, ready: agentState.value.ready, online: online.value }));
const collapsed = ref(false);
const multiline = ref(false);
const editor = ref<HTMLTextAreaElement>();
function measure() {
  const el = editor.value;
  if (!el) return;
  const scroll = el.scrollTop;
  el.style.height = '0px';
  const height = el.scrollHeight;
  const style = getComputedStyle(el);
  const limit = 3 * parseFloat(style.lineHeight) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  multiline.value = height > limit + 1;
  el.style.height = `${collapsed.value ? Math.min(limit, height) : height}px`;
  el.scrollTop = scroll;
}
let observer: ResizeObserver;
onMounted(() => {
  const fit = () => { if (toolbar.value) fitComposer(toolbar.value); };
  fitObserver = new ResizeObserver(fit);
  fitObserver.observe(toolbar.value!);
  for (const child of toolbar.value!.children) fitObserver.observe(child);
  fitMutation = new MutationObserver((records) => {
    // Slot roots can be replaced when the active conversation changes. Stop
    // retaining detached roots, and observe the new ones before fitting.
    if (records.some(record => record.type === 'childList')) {
      fitObserver.disconnect();
      fitObserver.observe(toolbar.value!);
      for (const child of toolbar.value!.children) fitObserver.observe(child);
    }
    fit();
  });
  fitMutation.observe(toolbar.value!, { childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:["class", "value"] });
  fit();
  let width = -1;
  observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width !== width) { width = entry.contentRect.width; measure(); }
  });
  observer.observe(editor.value!);
  measure();
});
onUnmounted(() => { observer.disconnect(); fitObserver.disconnect(); fitMutation.disconnect(); });
watch(() => draft.value, measure, { flush: 'post' });
async function toggleSize() {
  collapsed.value = !collapsed.value;
  measure();
  await nextTick();
  editor.value?.focus({preventScroll:true});
}

// Typing "/" lists the slash commands; arrows pick, Tab or Enter completes.
const menuIndex = ref(0);
const menuClosed = ref(false);
const matches = computed(() => {
  const m = draft.value.match(/^\/(\S*)$/);
  return m && !menuClosed.value
    ? commands.filter((c) => c.name.startsWith(m[1].toLowerCase()))
    : [];
});
watch(
  () => draft.value,
  () => {
    menuIndex.value = 0;
    if (!draft.value.startsWith("/")) menuClosed.value = false;
  },
);
// Enter on a fully typed name runs it unless it needs an argument; otherwise the name completes.
async function pick(command: SlashCommand, enter = false) {
  const runNow =
    !command.args || (enter && command.args.startsWith("[") && draft.value === `/${command.name}`);
  if (!runNow) draft.value = `/${command.name} `;
  else {
    draft.value = `/${command.name}`;
    await send();
  }
}
function keydown(e: KeyboardEvent) {
  if (!matches.value.length) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    }
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const n = matches.value.length;
    menuIndex.value = (menuIndex.value + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
  } else if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))
    void pick(matches.value[menuIndex.value], e.key === "Enter");
  else if (e.key === "Escape") menuClosed.value = true;
  else return;
  e.preventDefault();
  e.stopPropagation();
}

async function runCommand(text: string) {
  const parsed = parseCommand(text, commands);
  if (!parsed) return false;
  pending.value = true;
  await attempt(async () => {
    await parsed.command.run(parsed.arg);
    draft.value = "";
  });
  pending.value = false;
  return true;
}

// A retried send (same agent, text and mode) reuses its requestId, so the device admits it once.
async function send() {
  const content = draft.value.trim();
  const handle = agentHandle.value;
  if (!content || pending.value || !handle) return;
  if (content.startsWith("/") && (await runCommand(content))) return;
  pending.value = true;
  const t = selected.value!;
  const key = `${t.deviceId}/${t.sessionId}/${t.agentId}`;
  const storageKey = `dpi.pending-send:${key}`;
  let saved: { key: string; content: string; mode: string; requestId: string } | undefined;
  try {
    saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
  } catch {}
  const requestId =
    saved?.key === key && saved.content === content && saved.mode === mode.value
      ? saved.requestId
      : newId();
  sessionStorage.setItem(
    storageKey,
    JSON.stringify({ key, content, mode: mode.value, requestId }),
  );
  await attempt(async () => {
    await handle.send(content, mode.value, requestId);
    sessionStorage.removeItem(storageKey);
    draft.value = "";
  });
  pending.value = false;
  // Global auto-subscribe (#99): a message sent in this thread selects it for
  // push (per the install's toggle; muted threads are skipped hub-side).
  void autoSubscribeSelectedThread(t);
}

function withdraw(id: number) {
  void attempt(() => agentHandle.value!.withdraw(id));
}
</script>

<template>
  <div class="composer-region">
    <div v-if="agentState.inbox.length" class="queue">
      <div v-for="item in agentState.inbox" :key="item.id">
        <Clock3 :size="18" /><span
          >{{ item.mode === "steer" ? "Steer" : "Queued" }}:
          {{ item.content ?? "Context update" }}</span
        ><FleetButton variant="icon" icon-only
          class=""
          :aria-label="`Withdraw submission ${item.id}`"
          title="Withdraw queued input"
          @click="withdraw(item.id)"
        >
          <X :size="18" />
        </FleetButton>
      </div>
    </div>
    <div class="composer">
      <ul v-if="matches.length" class="slash-menu" role="listbox" aria-label="Slash commands">
        <li
          v-for="(c, i) in matches"
          :key="c.name"
          role="option"
          :aria-selected="i === menuIndex"
          :class="{ active: i === menuIndex }"
          @mousedown.prevent="pick(c)"
        >
          <code>/{{ c.name }}</code><span v-if="c.args" class="slash-args">{{ c.args }}</span
          ><span class="slash-desc">{{ c.description }}</span>
        </li>
      </ul>
      <div class="draft-field"><textarea
        :id="editorId"
        ref="editor"
        v-model="draft"
        rows="1"
        placeholder="Give your agent something to do, or type / for commands…"
        aria-label="Message your agent"
        @keydown="keydown"
      />
      <FleetButton variant="icon" icon-only v-if="multiline" type="button" class="draft-size" :aria-controls="editorId" :aria-expanded="!collapsed" :aria-label="collapsed ? 'Expand editor' : 'Collapse editor'" @mousedown.prevent @click="toggleSize"><component :is="collapsed ? Maximize2 : Minimize2" :size="16" /></FleetButton></div>
      <div ref="toolbar" class="composer-toolbar" @change="() => toolbar && fitComposer(toolbar)"><slot />
        <div class="send-actions">
          <div class="queue-mode">
            <select
              v-model="mode"
              aria-label="When busy"
              title="Follow-up waits for this run. Steer joins after a tool round."
            >
              <option value="followUp">Follow-up</option>
              <option value="steer">Steer</option>
              <option value="reject">Reject if busy</option></select
            >
          </div>
          <FleetButton variant="icon" icon-only
            class="send" :class="{ 'is-abort': action.kind === 'abort' }"
            :aria-label="action.kind === 'abort' ? 'Abort foreground work' : 'Send message'"
            :disabled="action.disabled"
            @click="action.kind === 'abort' ? interrupt() : send()"
          >
            <Octagon v-if="action.kind === 'abort'" :size="20" />
            <ArrowUp v-else :size="20" />
          </FleetButton>
        </div>
      </div>
    </div>
    <div class="composer-footnote">
      <span><i class="live-dot" />Closing this window never interrupts your agent.</span>
    </div>
  </div>
</template>
