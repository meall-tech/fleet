import type { PackProposal } from "@sdk/pack-workflow";

export function proposalUrl(deviceId: string, id?: string): string {
  const base = `/api/devices/${encodeURIComponent(deviceId)}/v1/packs/proposals`;
  return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
}

async function proposalResponse(response: Response): Promise<unknown> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? `Pack review request failed (${response.status})`);
  return data;
}

export async function listPackProposals(deviceId: string, signal?: AbortSignal): Promise<PackProposal[]> {
  const data = await proposalResponse(await fetch(proposalUrl(deviceId), { signal, cache: "no-store" }));
  if (!Array.isArray(data)) throw new Error("Invalid pack proposal list");
  return data as PackProposal[];
}

export async function getPackProposal(deviceId: string, id: string, signal?: AbortSignal): Promise<PackProposal> {
  return await proposalResponse(await fetch(proposalUrl(deviceId, id), { signal, cache: "no-store" })) as PackProposal;
}

export async function decidePackProposal(deviceId: string, proposal: Pick<PackProposal, "id" | "sha256">, approved: boolean, note: string, signal?: AbortSignal): Promise<PackProposal> {
  return await proposalResponse(await fetch(`${proposalUrl(deviceId, proposal.id)}/decision`, {
    method: "POST", signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approved, sha256: proposal.sha256, ...(note.trim() ? { note: note.trim() } : {}) }),
  })) as PackProposal;
}
