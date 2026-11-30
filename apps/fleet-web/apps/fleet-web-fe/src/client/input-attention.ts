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
    const tasks = network.devices.value.filter(d => d.status === 'online' && d.info?.capabilities?.includes('operator-input')).flatMap(d =>
      (d.tree?.sessions ?? []).map(s => async () => {
        const key = inputSessionKey(d.id, s.id);
        const request = new AbortController();
        const abort = () => request.abort();
        controller.signal.addEventListener('abort', abort, { once: true });
        const deadline = setTimeout(abort, 5000);
        try { next[key] = [...new Set((await listOperatorInputs(d.id, s.id, request.signal)).filter(r => r.state === 'pending').map(r => r.agentId))]; }
        catch { next[key] = []; }
        finally { clearTimeout(deadline); controller.signal.removeEventListener('abort', abort); }
      }));
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, async () => {
      while (!stopped && cursor < tasks.length) await tasks[cursor++]!();
    }));
    if (!stopped) {
      // A device/session can disappear while its request is in flight. Never
      // resurrect its attention from an old network snapshot after reconnect.
      const live = new Set(network.devices.value
        .filter(d => d.status === 'online' && d.info?.capabilities?.includes('operator-input'))
        .flatMap(d => (d.tree?.sessions ?? []).map(s => inputSessionKey(d.id, s.id))));
      inputAttention.value = Object.fromEntries(Object.entries(next).filter(([key]) => live.has(key)));
      timer = setTimeout(() => void refresh(), 2500);
    }
  }
  void refresh();
  onBeforeUnmount(() => { stopped = true; controller.abort(); clearTimeout(timer); });
}
