<!-- Tools tab body, extracted from Inspector.vue so it can also render as a
     free-floating dock panel. -->
<script setup lang="ts">
import FleetButton from "../../design/Button.vue";
import { computed } from "vue";
import { ShieldCheck, Wrench } from "@lucide/vue";
import { attempt, notify } from "../../client/store";
import { useChat } from "../../client/chat";
const { agentHandle, detail, refreshDetail } = useChat();
import { toolSignature } from "../../client/signature";

// Each tool's parameters as a highlighted TypeScript declaration, rebuilt only when the tools change.
const signatures = computed(
  () => new Map(detail.value?.tools.map((t) => [t.name, toolSignature(t.name, t.parameters)])),
);
const readOnly = computed(() => detail.value?.config.readOnly === true);
const offeredTools = computed(() => detail.value?.tools.filter((t) => t.offered).length ?? 0);

function configure(
  patch: Parameters<NonNullable<typeof agentHandle.value>["configure"]>[0],
  done?: string,
) {
  void attempt(async () => {
    await agentHandle.value!.configure(patch);
    await refreshDetail();
    if (done) notify(done);
  });
}
</script>

<template>
  <div class="panel-heading">
    <h2>Tools</h2>
    <span class="tag">{{ offeredTools }} / {{ detail?.tools.length ?? 0 }}</span>
  </div>
  <p class="hint">
    Every tool this agent's extensions provide. Open one to see its definition.
  </p>
  <div class="hook-card">
    <div>
      <ShieldCheck :size="18" /><strong>Read only</strong
      ><FleetButton variant="secondary"
        class="switch"
        role="switch"
        :aria-checked="readOnly"
        aria-label="Read only"
        :class="{ on: readOnly }"
        @click="
          configure(
            { readOnly: !readOnly },
            readOnly
              ? 'Read only off. Every tool is back.'
              : 'Read only on. Tools that write are disabled.',
          )
        "
      >
        <span />
      </FleetButton>
    </div>
    <p>
      Offers this agent only tools that read. Tools that create, update or delete leave its
      next request, and the choice is stored with the agent.
    </p>
  </div>
  <details
    v-for="tool in detail?.tools"
    :key="tool.name"
    class="tool-row"
    :class="{ disabled: !tool.offered }"
  >
    <summary>
      <Wrench :size="18" /><strong>{{ tool.name }}</strong
      ><span v-if="!tool.offered" class="tag tool-disabled">disabled</span
      ><span class="tag">{{
        tool.replay === "safe" ? "replay safe" : "interrupt on crash"
      }}</span>
    </summary>
    <p>{{ tool.description }}</p>
    <pre
      v-if="tool.parameters"
      class="tool-signature"
      :aria-label="`${tool.name} TypeScript definition`"
    ><code><span v-for="(t, i) in signatures.get(tool.name)" :key="i" :class="`tk-${t.kind}`">{{ t.text }}</span></code></pre>
    <small>{{
      tool.replay === "safe"
        ? "An interrupted execution may run again after recovery."
        : "A crash records an interrupted result instead of rerunning this effect."
    }}</small>
  </details>
</template>
