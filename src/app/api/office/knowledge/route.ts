import { isKnowledgeId, KNOWLEDGE_LIMITS, KNOWLEDGE_SOURCE_KINDS, type KnowledgeSource } from "@/lib/office/knowledge";
import {
  decideKnowledge,
  findKnowledge,
  getKnowledgeEntry,
  KnowledgeError,
  proposeKnowledge,
} from "@/lib/office/knowledgeStore";
import { normalizeGatewayKey } from "@/lib/studio/settings";
import { loadStudioSettings } from "@/lib/studio/settings-store";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 96 * 1024;
const MAX_GATEWAY_URL_LENGTH = 2_048;
const CONTROL_CHARACTERS = /\p{Cc}/u;

const respond = (value: unknown, status = 200) => Response.json(value, {
  status,
  headers: { "Cache-Control": "no-store" },
});

const invalidInput = () => new KnowledgeError(400, "invalid_input", "Invalid knowledge request.");

function allowOrigin(request: Request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;

  const requestUrl = new URL(request.url);
  const host = request.headers.get("host") ?? requestUrl.host;
  if (!host || /[\s/?#@\\]/u.test(host)) return false;
  const forwardedProtocol = process.env.TRUSTED_PROXY === "1"
    ? request.headers.get("x-forwarded-proto")?.split(",").at(-1)?.trim()
    : undefined;
  const protocol = forwardedProtocol === "https" || forwardedProtocol === "http"
    ? `${forwardedProtocol}:`
    : requestUrl.protocol;
  try {
    return origin === new URL(`${protocol}//${host}`).origin;
  } catch {
    return false;
  }
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalidInput();
  return input as Record<string, unknown>;
}

async function readBody(request: Request) {
  const mediaType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new KnowledgeError(415, "invalid_content_type", "Provide a JSON knowledge request.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw invalidInput();
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let data = "";
    let size = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.byteLength;
      if (size > MAX_BODY_BYTES) {
        // Stop consuming the request without waiting for any additional bytes.
        void reader.cancel().catch(() => undefined);
        throw new KnowledgeError(413, "input_too_large", "The knowledge request is too large.");
      }
      data += decoder.decode(chunk.value, { stream: true });
    }
    return record(JSON.parse(data + decoder.decode()));
  } catch (error) {
    if (error instanceof KnowledgeError) throw error;
    throw invalidInput();
  } finally {
    reader.releaseLock();
  }
}

function text(value: unknown, maxLength: number, options?: { multiline?: boolean; optional?: boolean }) {
  if (typeof value !== "string" || value.length > maxLength) throw invalidInput();
  const cleaned = value.replace(/\r\n?/gu, "\n").trim();
  if ((!options?.optional && !cleaned) ||
    CONTROL_CHARACTERS.test(options?.multiline ? cleaned.replace(/[\n\t]/gu, "") : cleaned)) {
    throw invalidInput();
  }
  return cleaned;
}

function gatewayIdentity(value: unknown) {
  try {
    const key = normalizeGatewayKey(text(value, MAX_GATEWAY_URL_LENGTH));
    if (!key) return null;
    const url = new URL(key);
    if (!["ws:", "wss:", "http:", "https:"].includes(url.protocol)) return null;
    if (url.hostname === "[::1]") url.hostname = "localhost";
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function activeGateway(value: unknown) {
  const requested = gatewayIdentity(value);
  if (!requested) throw invalidInput();
  const configured = gatewayIdentity(loadStudioSettings().gateway?.url);
  if (!configured || configured !== requested) {
    throw new KnowledgeError(409, "gateway_changed", "The configured Studio gateway changed. Reconnect before using knowledge.");
  }
  return configured;
}

function sourceUrl(reference: string) {
  try {
    const url = new URL(reference);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password &&
      url.href.length <= KNOWLEDGE_LIMITS.sourceUrl) {
      return url.href;
    }
  } catch {
    // The source must be a complete web URL.
  }
  throw invalidInput();
}

function sources(value: unknown): KnowledgeSource[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > KNOWLEDGE_LIMITS.sources) throw invalidInput();
  return value.map((item) => {
    const input = record(item);
    const kind = KNOWLEDGE_SOURCE_KINDS.find((kind) => kind === input.kind);
    if (!kind) throw invalidInput();
    const label = text(input.label, KNOWLEDGE_LIMITS.sourceLabel);
    if (kind === "url") return { kind, label, reference: sourceUrl(text(input.reference, KNOWLEDGE_LIMITS.sourceUrl)) };
    const reference = input.reference === undefined ? undefined : text(input.reference, KNOWLEDGE_LIMITS.sourceReference);
    return { kind, label, ...(reference ? { reference } : {}) };
  });
}

function identifier(input: unknown) {
  if (!isKnowledgeId(input)) throw invalidInput();
  return input;
}

export async function POST(request: Request) {
  if (!allowOrigin(request)) {
    return respond({ error: "Knowledge requests must come from the Studio origin.", code: "forbidden_origin" }, 403);
  }
  try {
    const body = await readBody(request);
    const gateway = activeGateway(body.gatewayUrl);
    switch (body.action) {
      case "search":
        return respond({ results: findKnowledge(gateway, text(body.q, KNOWLEDGE_LIMITS.query, { optional: true })) });
      case "read": {
        const entry = getKnowledgeEntry(gateway, identifier(body.id));
        if (!entry) throw new KnowledgeError(404, "not_found", "Knowledge entry not found.");
        return respond({ entry });
      }
      case "propose":
        return respond({ proposal: proposeKnowledge(gateway, {
          title: text(body.title, KNOWLEDGE_LIMITS.title),
          content: text(body.content, KNOWLEDGE_LIMITS.content, { multiline: true }),
          sources: sources(body.sources),
        }) });
      case "create":
      case "cancel":
        return respond(decideKnowledge(gateway, { action: body.action, proposalId: identifier(body.proposalId) }));
      case "append":
        return respond(decideKnowledge(gateway, {
          action: body.action, proposalId: identifier(body.proposalId), targetId: identifier(body.targetId),
        }));
      default:
        throw invalidInput();
    }
  } catch (error) {
    if (error instanceof KnowledgeError) return respond({ error: error.message, code: error.code }, error.status);
    console.error("Could not access the Studio knowledge store.");
    return respond({ error: "Could not access the Studio knowledge store.", code: "storage_error" }, 500);
  }
}
