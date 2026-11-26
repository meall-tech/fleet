import type { OperatorInputRequest } from "@sdk/operator-input";
import { deviceClient } from "./hub";

export const listOperatorInputs = (deviceId: string, sessionId: string, signal?: AbortSignal) =>
  deviceClient(deviceId).request<OperatorInputRequest[]>(
    "GET",
    `/v1/sessions/${encodeURIComponent(sessionId)}/operator-inputs`,
    undefined,
    { signal },
  );

export const replyOperatorInput = (deviceId: string, sessionId: string, id: string, value: string) =>
  deviceClient(deviceId).request<{ ok: true }>(
    "POST",
    `/v1/sessions/${encodeURIComponent(sessionId)}/operator-inputs/${encodeURIComponent(id)}/reply`,
    { value },
  );

export const cancelOperatorInput = (deviceId: string, sessionId: string, id: string) =>
  deviceClient(deviceId).request<{ ok: true }>(
    "POST",
    `/v1/sessions/${encodeURIComponent(sessionId)}/operator-inputs/${encodeURIComponent(id)}/cancel`,
    {},
  );
