import type { OperatorInputRequest } from "../../fleet-sdk/src/operator-input.ts";
import type { App } from "./app.ts";

export const listOperatorInputs = (app: App, sessionId: string) =>
  app.client.request<OperatorInputRequest[]>(
    "GET",
    `/v1/sessions/${encodeURIComponent(sessionId)}/operator-inputs`,
  );

export const replyOperatorInput = (app: App, sessionId: string, id: string, value: string) =>
  app.client.request<{ ok: true }>(
    "POST",
    `/v1/sessions/${encodeURIComponent(sessionId)}/operator-inputs/${encodeURIComponent(id)}/reply`,
    { value },
  );

export const cancelOperatorInput = (app: App, sessionId: string, id: string) =>
  app.client.request<{ ok: true }>(
    "POST",
    `/v1/sessions/${encodeURIComponent(sessionId)}/operator-inputs/${encodeURIComponent(id)}/cancel`,
    {},
  );
