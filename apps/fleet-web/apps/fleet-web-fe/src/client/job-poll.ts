// A shared gate prevents a large expanded sidebar from flooding the device hub.
const waiting: Array<() => void> = [];
let active = 0;
export async function pollJob<T>(read: () => Promise<T>): Promise<T> {
  if (active >= 4) await new Promise<void>(resolve => waiting.push(resolve));
  else active++;
  try { return await read(); }
  finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}
export const phaseStatus = (status: string) => ({ pending: 'inactive', skipped: 'inactive', done: 'completed', aborted: 'cancelled' }[status] ?? status);
