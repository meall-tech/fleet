import type { RequestOptions } from "../../fleet-sdk/src/client.ts";
import type { OperatorInputRequest } from "../../fleet-sdk/src/operator-input.ts";
import type { App } from "./app.ts";

export const listOperatorInputs = (app: App, sessionId: string, options?: RequestOptions) =>
  app.client.request<OperatorInputRequest[]>(
    "GET",
    `/v1/sessions/${encodeURIComponent(sessionId)}/operator-inputs`,
    undefined,
    options,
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
