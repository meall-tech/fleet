<script setup lang="ts">
// Per-thread push control (#99): a small dialog, styled like the
// edit-thread-title prompt, showing this browser install's push state for the
// conversation currently open and offering subscribe/unsubscribe/mute/unmute.
// All state lives in the hub's per-install subscription record; this dialog is
// a thin renderer over the pure model in pwa/settingsModel.ts.
import { onMounted, ref } from "vue";
import { BellRing, BellOff, Bell, X } from "@lucide/vue";
import FleetButton from "../design/Button.vue";
import { hub, message } from "../client/hub";
import { replyKey, selected } from "../client/store";
import {
  currentPushSubscriptionId,
  fetchPushInstallState,
  fetchRegisterToken,
  pushThreadAction,
  type PushInstallState,
} from "../pwa/notifications";
import {
  subscriptionModeUi,
  threadPushActions,
  threadPushBadge,
  threadPushState,
  type ThreadPushState,
} from "../pwa/settingsModel";

const emit = defineEmits<{ close: [] }>();

const state = ref<ThreadPushState>("not-subscribed");
const mode = ref<"all" | "selected">("all");
const modeBadge = ref("");
const available = ref(true);
const busy = ref(false);
const error = ref("");

const key = () => {
  const t = selected.value;
  return t ? replyKey(t.deviceId, t.sessionId, t.agentId) : "";
};

/** Credential: the operator key when management is enabled, else the scoped
 * registration token (#97) — same dual model as the subscription endpoints. */
async function credential(): Promise<string> {
  try {
    const management = await hub.management();
    if (management.enabled && management.operatorKey) return management.operatorKey;
  } catch {
    /* fall through to the register token */
  }
  return fetchRegisterToken();
}

async function load() {
  const conversationKey = key();
  if (!conversationKey) return void (available.value = false);
  try {
    const id = await currentPushSubscriptionId();
    if (!id) {
      available.value = false;
      return;
    }
    const record = await fetchPushInstallState(id, await credential());
    if (!record) {
      available.value = false;
      return;
    }
    mode.value = record.mode;
    modeBadge.value = subscriptionModeUi(record.mode, record.threads.length).badge;
    state.value = threadPushState(record.mode, record.threads, record.muted, conversationKey);
    available.value = true;
  } catch {
    available.value = false;
  }
}

async function apply(action: "subscribe" | "unsubscribe" | "mute" | "unmute") {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const id = await currentPushSubscriptionId();
    const record = id
      ? await pushThreadAction(id, key(), action, await credential())
      : undefined;
    if (!record) throw Error("The push state could not be updated.");
    mode.value = record.mode;
    modeBadge.value = subscriptionModeUi(record.mode, record.threads.length).badge;
    state.value = threadPushState(record.mode, record.threads, record.muted, key());
  } catch (e) {
    error.value = message(e);
  } finally {
    busy.value = false;
  }
}

const badge = () => threadPushBadge(state.value);
const actions = () => threadPushActions(state.value);

onMounted(() => void load());
</script>

<template>
  <div class="modal-backdrop" @click.self="!busy && emit('close')">
    <section
      class="modal thread-push-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="thread-push-title"
    >
      <header>
        <h2 id="thread-push-title"><Bell :size="16" /> Notifications for this thread</h2>
        <FleetButton variant="icon" icon-only class="" aria-label="Close dialog" @click="emit('close')">
          <X :size="18" />
        </FleetButton>
      </header>
      <template v-if="available">
        <p>
          <span class="settings-badge" :data-tone="badge().tone" data-test="thread-push-badge">{{
            badge().badge
          }}</span>
          <span class="thread-push-mode" data-test="thread-push-mode">{{ modeBadge }}</span>
        </p>
        <p class="settings-status">
          Per browser install. Muted threads never notify and are never auto re-added.
        </p>
        <div class="settings-row" data-test="thread-push-actions">
          <FleetButton
            variant="secondary"
            data-test="thread-subscribe"
            :disabled="busy || !actions().subscribe"
            @click="apply('subscribe')"
            ><BellRing :size="16" />Subscribe</FleetButton
          >
          <FleetButton
            variant="secondary"
            data-test="thread-unsubscribe"
            :disabled="busy || !actions().unsubscribe"
            @click="apply('unsubscribe')"
            >Unsubscribe</FleetButton
          >
          <FleetButton
            variant="secondary"
            data-test="thread-mute"
            :disabled="busy || !actions().mute"
            @click="apply('mute')"
            ><BellOff :size="16" />Mute</FleetButton
          >
          <FleetButton
            variant="secondary"
            data-test="thread-unmute"
            :disabled="busy || !actions().unmute"
            @click="apply('unmute')"
            >Unmute</FleetButton
          >
        </div>
        <p v-if="error" class="message-error" role="alert">{{ error }}</p>
      </template>
      <p v-else class="settings-status" data-test="thread-push-unavailable">
        This browser has no push subscription yet. Enable notifications and subscribe in Settings
        to control this thread.
      </p>
      <footer>
        <FleetButton variant="secondary" class="" @click="emit('close')">Close</FleetButton>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.thread-push-modal {
  max-width: 420px;
}
.settings-badge {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  border: 1px solid var(--line);
  background: var(--neutral-fill);
}
.settings-badge[data-tone="positive"] {
  color: var(--positive-foreground, var(--foreground));
  border-color: color-mix(in srgb, var(--foreground) 35%, transparent);
}
.settings-badge[data-tone="negative"] {
  color: var(--danger-foreground, var(--foreground));
  border-color: color-mix(in srgb, var(--foreground) 45%, transparent);
}
.thread-push-mode {
  margin-left: 0.5rem;
  color: var(--text-dim, currentcolor);
  font-size: 0.85rem;
}
.thread-push-modal .settings-row {
  flex-wrap: wrap;
  gap: 0.5rem;
}
</style>
