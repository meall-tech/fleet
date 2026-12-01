// Device/session identity is part of the key: agent IDs are only session-local.
export const replyKey = (device: string, session: string, agent: number) => JSON.stringify([device, session, agent]);
export function observeReply(versions: Map<string, number | undefined>, unread: Set<string>, key: string, reply: number | undefined) {
  if (versions.has(key) && reply !== undefined && versions.get(key) !== reply) unread.add(key);
  if (reply !== undefined || !versions.has(key)) versions.set(key, reply);
}
