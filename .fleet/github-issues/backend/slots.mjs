// Called inside the coordinator transaction. Only proved terminal owners may
// be removed; no clocks/leases can evict a running or unreachable job.
export function admitSlot(owners, terminal, key, owner) {
  for (const id of terminal) delete owners[id];
  if (owners[key]) return;
  if (Object.keys(owners).length >= 3) throw Error('Global implementer JOB limit (3) reached; retry after an admitted job settles.');
  owners[key] = owner;
}
