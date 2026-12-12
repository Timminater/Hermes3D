// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/office/knowledge/route";
import { KNOWLEDGE_LIMITS, type KnowledgeEntry, type KnowledgeProposal } from "@/lib/office/knowledge";

const config = vi.hoisted(() => ({ gatewayUrl: "ws://localhost:18789" }));
vi.mock("@/lib/studio/settings-store", () => ({
  loadStudioSettings: () => ({ gateway: { url: config.gatewayUrl } }),
}));

const gatewayA = "ws://localhost:18789";
const gatewayB = "wss://studio.example/gateway";
const origin = "http://localhost:3000";
const decision = "We chose Redis to cache API responses during the first release.";

let stateDir: string;

const request = (body: Record<string, unknown>, headers: HeadersInit = {}): Request => new Request(`${origin}/api/office/knowledge`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: origin, ...headers },
  body: JSON.stringify({ gatewayUrl: config.gatewayUrl, ...body }),
});

const send = (body: Record<string, unknown>, headers?: HeadersInit) => POST(request(body, headers));

async function propose(title = "Redis decision", content = decision, sources?: unknown) {
  const response = await send({ action: "propose", title, content, sources });
  expect(response.status).toBe(200);
  return (await response.json()).proposal as KnowledgeProposal;
}

async function create(proposal: KnowledgeProposal) {
  const response = await send({ action: "create", proposalId: proposal.id });
  expect(response.status).toBe(200);
  return (await response.json()).entry as KnowledgeEntry;
}

const storeDirectory = () => path.join(stateDir, "hermes3d", "knowledge",
  createHash("sha256").update(new URL(config.gatewayUrl).href).digest("hex"));

beforeEach(() => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "office-knowledge-"));
  vi.stubEnv("HERMES_STATE_DIR", stateDir);
  vi.useFakeTimers({ toFake: ["Date"] });
  config.gatewayUrl = gatewayA;
});

afterEach(async () => {
  // Expire previews left in memory by previous test cases.
  vi.setSystemTime(Date.now() + 16 * 60 * 1000);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await send({ action: "cancel", proposalId: randomUUID() });
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(stateDir, { recursive: true, force: true });
});

describe("Studio knowledge API", () => {
  it("keeps drafts private until confirmation and reloads committed sections and provenance", async () => {
    const sources = [{ kind: "chat", label: "Architecture chat", reference: "turn-4" }];
    const proposal = await propose("Redis decision", decision, sources);
    expect(proposal.matches).toEqual([]);
    expect(fs.readdirSync(stateDir)).toEqual([]);
    const empty = await send({ action: "search", q: "Redis" });
    expect(await empty.json()).toEqual({ results: [] });
    expect(empty.headers.get("Cache-Control")).toBe("no-store");

    const entry = await create(proposal);
    expect(entry.sections).toEqual([{ content: decision, sources, createdAt: entry.createdAt }]);
    const repeated = await create(proposal);
    expect(repeated).toEqual(entry);
    expect(fs.readdirSync(storeDirectory())).toEqual(["1.json"]);

    vi.resetModules();
    const { POST: freshPost } = await import("@/app/api/office/knowledge/route");
    const freshRead = await freshPost(request({ action: "read", id: entry.id }));
    expect(await freshRead.json()).toEqual({ entry });
    const replay = await freshPost(request({ action: "create", proposalId: proposal.id }));
    expect(await replay.json()).toEqual({ entry });
  });

  it("ranks across titles, full text and provenance and returns sources for the fragment", async () => {
    const primarySource = [{ kind: "standup", label: "Vrijdagstand-up", reference: "meeting-6" }];
    const source = [{ kind: "url", label: "Rollback runbook", reference: "https://example.test/rollback" }];
    const high = await create(await propose("Café Redis rollback", decision, primarySource));
    await create(await propose("Weekly notes", "Someone mentioned Redis and a possible rollback in passing."));
    const content = `${"We agreed on new parameters today. ".repeat(12)}Rollback runbook uses switch no-fallback before releasing traffic.`;
    const append = await propose("Café Redis rollback", content, source);
    expect(append.matches.map(({ id }) => id)).toContain(high.id);
    const applied = await send({ action: "append", proposalId: append.id, targetId: high.id });
    expect(applied.status).toBe(200);
    expect((await applied.json()).entry.sections).toHaveLength(2);

    const response = await send({ action: "search", q: "cafe redis no-fallback" });
    const { results } = await response.json();
    expect(results[0]).toMatchObject({ id: high.id, sources: source });
    expect(results[0].fragment).toContain("switch no-fallback");
    expect(results[0].fragment.length).toBeLessThan(205);
    const provenanceSearch = await send({ action: "search", q: "Vrijdagstand-up" });
    expect((await provenanceSearch.json()).results[0]).toMatchObject({ id: high.id, sources: primarySource });
  });

  it("shows near duplicates and requires a fresh review when a concurrent duplicate is saved", async () => {
    const proposedFirst = await propose();
    const alternative = "We chose Redis to cache API responses during the first public release.";
    const proposedSecond = await propose("Release cache", alternative);
    const entry = await create(proposedFirst);

    const stale = await send({ action: "create", proposalId: proposedSecond.id });
    expect(stale.status).toBe(409);
    expect((await stale.json()).code).toBe("proposal_stale");
    const reviewed = await propose("Release cache", alternative);
    expect(reviewed.matches[0]).toMatchObject({ id: entry.id, duplicate: true });
    const original = await send({ action: "read", id: entry.id });
    expect((await original.json()).entry.sections).toHaveLength(1);
    expect((await create(reviewed)).id).not.toBe(entry.id);
  });

  it("only appends to reviewed, unchanged targets and supports safe confirmation retries", async () => {
    const original = await create(await propose());
    const patch = await propose("Redis decision", "The initial cap is 30 minutes per item.");
    const later = await propose("Redis decision", "The monitoring team will watch eviction counters.");

    expect((await send({ action: "append", proposalId: patch.id, targetId: randomUUID() })).status).toBe(409);
    const saved = await send({ action: "append", proposalId: patch.id, targetId: original.id });
    expect(saved.status).toBe(200);
    const replay = await send({ action: "append", proposalId: patch.id, targetId: original.id });
    expect((await replay.json()).entry.sections).toHaveLength(2);
    expect((await send({ action: "create", proposalId: patch.id })).status).toBe(409);
    expect((await send({ action: "append", proposalId: later.id, targetId: original.id })).status).toBe(409);
  });

  it("prevents a competing cancellation and confirmation from both succeeding", async () => {
    const cancelled = await propose();
    const requests = [
      send({ action: "cancel", proposalId: cancelled.id }),
      send({ action: "create", proposalId: cancelled.id }),
    ];
    const [cancel, confirm] = await Promise.all(requests);
    expect([cancel.status, confirm.status].sort()).toEqual([200, 409]);
    if (cancel.ok) {
      expect(await (await send({ action: "cancel", proposalId: cancelled.id })).json()).toEqual({ cancelled: true });
      expect((await send({ action: "create", proposalId: cancelled.id })).status).toBe(409);
      expect(fs.readdirSync(stateDir)).toEqual([]);
    } else {
      expect(fs.readdirSync(storeDirectory())).toEqual(["1.json"]);
    }
  });

  it("isolates entries and pending proposals to the configured gateway", async () => {
    const entry = await create(await propose());
    const proposal = await propose("Confidential roadmap", "Studio roadmap draft.");
    config.gatewayUrl = gatewayB;
    expect((await send({ action: "read", id: entry.id })).status).toBe(404);
    expect((await send({ action: "create", proposalId: proposal.id })).status).toBe(410);
    expect((await send({ action: "search", gatewayUrl: gatewayA, q: "Redis" })).status).toBe(409);
    const response = await send({ action: "search", q: "" });
    expect(await response.json()).toEqual({ results: [] });
    config.gatewayUrl = gatewayA;
    const restored = await send({ action: "read", id: entry.id });
    expect((await restored.json()).entry).toEqual(entry);
    const localAlias = await send({ action: "read", gatewayUrl: "ws://127.0.0.1:18789", id: entry.id });
    expect((await localAlias.json()).entry).toEqual(entry);
  });

  it("bounds payloads and validates sources and request origin before persisting", async () => {
    const body = { action: "propose", title: "a", content: "b" };
    expect((await send(body, { Origin: "https://outside.test" })).status).toBe(403);
    expect((await send(body, { "Sec-Fetch-Site": "same-site" })).status).toBe(403);
    expect((await send(body, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await send({ ...body, content: "a".repeat(100_000) })).status).toBe(413);
    expect((await send({ ...body, content: "a".repeat(KNOWLEDGE_LIMITS.content + 1) })).status).toBe(400);
    for (const reference of ["file:///home/data/secret", "javascript:alert(1)", "https://user:pass@example.test/"]) {
      expect((await send({ ...body, sources: [{ kind: "url", label: "Reference", reference }] })).status).toBe(400);
    }
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("releases active slots on cancellation and expires unconfirmed drafts", async () => {
    vi.setSystemTime("2090-01-01T10:00:00Z");
    const proposals = await Promise.all(Array.from({ length: 128 }, () => propose()));
    const extra = { action: "propose", title: "Extra", content: "Pending" };
    expect((await send(extra)).status).toBe(503);
    const cancelled = await send({ action: "cancel", proposalId: proposals[0].id });
    expect(await cancelled.json()).toEqual({ cancelled: true });
    expect((await send(extra)).status).toBe(200);
    vi.setSystemTime("2090-01-01T10:16:00Z");
    expect((await send({ action: "create", proposalId: proposals[1].id })).status).toBe(410);
    expect(fs.readdirSync(stateDir)).toEqual([]);
  });

  it("revalidates after another process publishes the same sequence number", async () => {
    const proposal = await propose();
    const link = fs.linkSync;
    const competingEntry = randomUUID();
    vi.spyOn(fs, "linkSync").mockImplementationOnce((source, destination) => {
      fs.writeFileSync(destination, JSON.stringify({
        proposalId: randomUUID(),
        entryId: competingEntry,
        action: "create",
        title: "Wireless networking",
        section: { content: "We use WPA3.", sources: [], createdAt: new Date().toISOString() },
      }));
      return link(source, destination);
    });
    const ownEntry = await create(proposal);
    expect(fs.readdirSync(storeDirectory()).sort()).toEqual(["1.json", "2.json"]);
    const response = await send({ action: "search", q: "" });
    expect((await response.json()).results.map(({ id }: KnowledgeEntry) => id))
      .toEqual(expect.arrayContaining([competingEntry, ownEntry.id]));
  });

  it("refuses malformed records, gaps and symlinked storage", async () => {
    const directory = storeDirectory();
    const search = { action: "search", q: "" };
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "1.json"), "{}");
    expect((await send(search)).status).toBe(500);
    fs.renameSync(path.join(directory, "1.json"), path.join(directory, "2.json"));
    expect((await send(search)).status).toBe(500);
    fs.rmSync(directory, { recursive: true });
    fs.symlinkSync(stateDir, directory, "dir");
    expect((await send(search)).status).toBe(500);
    expect(consoleError).toHaveBeenCalledTimes(3);
  });
});
