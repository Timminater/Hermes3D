import { t } from "@/i18n";
import type {
  KnowledgeEntry,
  KnowledgeProposal,
  KnowledgeSearchResult,
  KnowledgeSource,
} from "@/lib/office/knowledge";

const ROUTE = "/api/office/knowledge";

export type KnowledgeDraft = { title: string; content: string; sources: KnowledgeSource[] };

export type KnowledgeDecision =
  | { action: "create" }
  | { action: "append"; targetId: string }
  | { action: "cancel" };

export class KnowledgeRequestError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(`Knowledge request failed (${status}).`);
  }
}

export function knowledgeErrorMessage(error: unknown, fallback: string) {
  return error instanceof KnowledgeRequestError && error.code === "gateway_changed"
    ? t("The active gateway changed. Reconnect before using knowledge notes.")
    : fallback;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object") {
    const code = body && typeof body === "object" && "code" in body && typeof body.code === "string"
      ? body.code : undefined;
    throw new KnowledgeRequestError(response.status, code);
  }
  return body as T;
}

function post<T>(body: object, signal?: AbortSignal) {
  return request<T>(ROUTE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export async function searchKnowledge(gatewayUrl: string, q: string, signal: AbortSignal) {
  const { results } = await post<{ results: KnowledgeSearchResult[] }>({ gatewayUrl, action: "search", q }, signal);
  if (!Array.isArray(results)) throw new KnowledgeRequestError(502);
  return results;
}

export async function readKnowledge(gatewayUrl: string, id: string, signal: AbortSignal) {
  const { entry } = await post<{ entry: KnowledgeEntry }>({ gatewayUrl, action: "read", id }, signal);
  if (entry?.id !== id) throw new KnowledgeRequestError(502);
  return entry;
}

export async function proposeKnowledge(gatewayUrl: string, draft: KnowledgeDraft) {
  const { proposal } = await post<{ proposal: KnowledgeProposal }>({ gatewayUrl, action: "propose", ...draft });
  if (!proposal?.id) throw new KnowledgeRequestError(502);
  return proposal;
}

export async function decideKnowledge(gatewayUrl: string, proposalId: string, decision: KnowledgeDecision) {
  const result = await post<{ entry?: KnowledgeEntry; cancelled?: boolean }>({ gatewayUrl, proposalId, ...decision });
  if (decision.action === "cancel" && result.cancelled === true) return null;
  if (decision.action === "create" && result.entry?.id) return result.entry;
  if (decision.action === "append" && result.entry?.id === decision.targetId) return result.entry;
  throw new KnowledgeRequestError(502);
}

export function knowledgeWebUrl(reference: string | undefined) {
  if (!reference) return null;
  try {
    const url = new URL(reference);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
