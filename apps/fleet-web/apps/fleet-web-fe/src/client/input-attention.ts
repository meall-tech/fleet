import { ref } from 'vue';
export const inputAttention = ref<Record<string, string[]>>({});
export const inputSessionKey = (device: string, session: string) => JSON.stringify([device, session]);

// Session requests are polled once per session, never copied into another conversation's form.
import { onBeforeUnmount } from 'vue';
import { network } from './store';
import { listOperatorInputs } from './operator-input';
export function useInputAttention() {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const controller = new AbortController();
  async function refresh() {
    const next: Record<string, string[]> = {};
    await Promise.all(network.devices.value.filter(d => d.status === 'online' && d.info?.capabilities?.includes('operator-input')).flatMap(d =>
      (d.tree?.sessions ?? []).map(async s => {
        const key = inputSessionKey(d.id, s.id);
        try { next[key] = [...new Set((await listOperatorInputs(d.id, s.id, controller.signal)).filter(r => r.state === 'pending').map(r => r.agentId))]; }
        catch { next[key] = inputAttention.value[key] ?? []; }
      })));
    if (!stopped) { inputAttention.value = next; timer = setTimeout(() => void refresh(), 2500); }
  }
  void refresh();
  onBeforeUnmount(() => { stopped = true; controller.abort(); clearTimeout(timer); });
}
