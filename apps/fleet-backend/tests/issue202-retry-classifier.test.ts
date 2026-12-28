import { test } from "node:test";
import assert from "node:assert/strict";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import type { AssistantMessage } from "@earendil-works/pi-ai";

const error = (errorMessage: string): AssistantMessage =>
  ({ role: "assistant", stopReason: "error", errorMessage, content: [] }) as unknown as AssistantMessage;

test("#202 retry classifier: reported overnight TLS/transport failure text", () => {
  // The exact error reported in #466 (TLS handshake failure against the provider).
  // PINNED OUTCOME on pi-ai 1.9.1: NOT retryable — the pinned RETRYABLE_PROVIDER_ERROR_PATTERN
  // has no EPROTO / TLS-handshake entries. The run therefore ends with runFailure(model_error)
  // and unattended recovery comes from the Fleet-side auto-continue retry (issue #202), which
  // retries the continue action with exponential backoff regardless of the upstream classifier.
  // If a future pi-ai upgrade starts classifying these as retryable, update this pin deliberately.
  assert.equal(isRetryableAssistantError(error("The TLS handshake failed. Does the server speak TLS on this port?")), false);
});

test("#202 retry classifier: bare EPROTO transport codes are not retried upstream either", () => {
  assert.equal(isRetryableAssistantError(error("EPROTO")), false);
  assert.equal(
    isRetryableAssistantError(
      error("write EPROTO 1:error:1408F10B:SSL routines:ssl3_get_record:wrong version number"),
    ),
    false,
  );
});

test("#202 retry classifier: baseline behavior of neighboring classes (regression pin)", () => {
  // Transient transport/network errors the classifier DOES retry.
  assert.equal(isRetryableAssistantError(error("fetch failed")), true);
  assert.equal(isRetryableAssistantError(error("read ECONNRESET")), true);
  assert.equal(isRetryableAssistantError(error("connect ETIMEDOUT 1.2.3.4:443")), true);
  // Deliberately fail-fast upstream: quota/billing exhaustion is a cap a retry cannot fix.
  assert.equal(isRetryableAssistantError(error("insufficient_quota: You exceeded your current quota")), false);
  assert.equal(isRetryableAssistantError(error("Monthly usage limit reached")), false);
  // Not an error stop reason → never retryable.
  assert.equal(
    isRetryableAssistantError({ role: "assistant", stopReason: "stop", content: [] } as unknown as AssistantMessage),
    false,
  );
});
