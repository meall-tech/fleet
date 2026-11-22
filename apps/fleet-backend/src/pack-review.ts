import { defineDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import { ApiFault } from "./errors.js";

/** Delivery receipts survive resets; forks cannot acquire the original target's receipt. */
export const PackReviewReceipts = defineDoc<{ receipts: Record<string, string> }>({
  kind: "fleet.pack-review", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({ receipts: {} }),
  checkpointWhen: () => false,
});

export async function appendPackReview(harness: Harness, agentId: ConversationId, proposalId: string, receiptKey: string, context: Context) {
  await harness.commit(async (tx) => {
    const document = await tx.doc(PackReviewReceipts, agentId);
    if (Object.hasOwn(document.receipts, receiptKey)) {
      if (document.receipts[receiptKey] !== proposalId) throw new ApiFault("conflict", "Review receipt already belongs to another proposal");
      return;
    }
    await tx.appendEntry(agentId, { kind: "fleet.pack-review", data: { version: 1, proposalId } });
    document.receipts[receiptKey] = proposalId;
  }, context);
}
