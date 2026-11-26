export interface OperatorInputRequest {
  id: string;
  requestKey: string;
  sessionId: string;
  agentId: string;
  title: string;
  prompt: string;
  secret: boolean;
  choices?: string[];
  state: "pending" | "answered" | "cancelled" | "interrupted";
  createdAt: number;
}

export type OperatorInputSpec = Omit<OperatorInputRequest, "id" | "state" | "createdAt">;
