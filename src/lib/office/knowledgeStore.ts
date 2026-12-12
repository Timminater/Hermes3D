import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { resolveStateDir } from "@/lib/hermes/paths";
import {
  KNOWLEDGE_LIMITS,
  KNOWLEDGE_SOURCE_KINDS,
  isKnowledgeId,
  type KnowledgeEntry,
  type KnowledgeProposal,
  type KnowledgeSection,
  type KnowledgeSource,
} from "./knowledge";
import { matchKnowledge, searchKnowledge } from "./knowledgeSearch";

const PROPOSAL_TTL_MS = 15 * 60 * 1000;
const MAX_PROPOSALS = 128;
const MAX_CHANGES = 2_000;
const MAX_COMMIT_ATTEMPTS = 5;
const MAX_CHANGE_BYTES = 192 * 1024;
const CHANGE_FILENAME = /^([1-9][0-9]*)\.json$/u;

type KnowledgeChange = {
  proposalId: string;
  section: KnowledgeSection;
} & ({ action: "create"; entryId: string; title: string } | { action: "append"; entryId: string });

type KnowledgeSnapshot = {
  directory: string;
  entries: Map<string, KnowledgeEntry>;
  changes: Map<string, KnowledgeChange>;
};

type PendingProposal = {
  directory: string;
  proposal: KnowledgeProposal;
  revisions: Map<string, number>;
  duplicates: Set<string>;
  changesCount: number;
};

type Draft = { title: string; content: string; sources: KnowledgeSource[] };
type Decision = { action: "create"; proposalId: string } | { action: "cancel"; proposalId: string } |
  { action: "append"; proposalId: string; targetId: string };

export class KnowledgeError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const storeDirectory = (gateway: string) => path.join(
  resolveStateDir(), "hermes3d", "knowledge", createHash("sha256").update(gateway).digest("hex"),
);
const changeFile = (directory: string, index: number) => path.join(directory, `${index}.json`);
const hasErrorCode = (error: unknown, code: string) => (error as NodeJS.ErrnoException)?.code === code;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

function parseChange(raw: string): KnowledgeChange {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || !isKnowledgeId(value.proposalId) || !isKnowledgeId(value.entryId) ||
    (value.action !== "create" && value.action !== "append")) {
    throw new Error("Invalid knowledge transaction.");
  }
  const { section } = value;
  if (!isRecord(section) || !isText(section.content, KNOWLEDGE_LIMITS.content) ||
    typeof section.createdAt !== "string" || !Number.isFinite(Date.parse(section.createdAt)) ||
    !Array.isArray(section.sources) || section.sources.length > KNOWLEDGE_LIMITS.sources) {
    throw new Error("Invalid knowledge transaction section.");
  }
  const sources: KnowledgeSource[] = section.sources.map((source: unknown) => {
    if (!isRecord(source) || !isText(source.label, KNOWLEDGE_LIMITS.sourceLabel)) {
      throw new Error("Invalid knowledge transaction source.");
    }
    const kind = KNOWLEDGE_SOURCE_KINDS.find((kind) => kind === source.kind);
    if (!kind) throw new Error("Invalid knowledge transaction source.");
    if (kind === "url") {
      if (!isText(source.reference, KNOWLEDGE_LIMITS.sourceUrl)) throw new Error("Invalid knowledge source URL.");
      const url = new URL(source.reference);
      if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
        throw new Error("Invalid knowledge source URL.");
      }
      return { kind, label: source.label, reference: url.href };
    }
    if (source.reference !== undefined && !isText(source.reference, KNOWLEDGE_LIMITS.sourceReference)) {
      throw new Error("Invalid knowledge source reference.");
    }
    return { kind, label: source.label, ...(source.reference ? { reference: source.reference } : {}) };
  });
  const change = {
    proposalId: value.proposalId,
    entryId: value.entryId,
    section: { content: section.content, createdAt: section.createdAt, sources },
  };
  if (value.action === "create") {
    if (!isText(value.title, KNOWLEDGE_LIMITS.title)) throw new Error("Invalid knowledge title.");
    return { action: value.action, title: value.title, ...change };
  }
  return { action: value.action, ...change };
}

let cachedSnapshot: KnowledgeSnapshot | undefined;
const proposals = new Map<string, PendingProposal>();
const cancelledProposals = new Map<string, { directory: string; expiresAt: number }>();

function applyChange(snapshot: KnowledgeSnapshot, change: KnowledgeChange) {
  if (snapshot.changes.has(change.proposalId)) throw new Error("Repeated knowledge transaction.");
  const date = change.section.createdAt;
  const entry = snapshot.entries.get(change.entryId);
  if (change.action === "create" && !entry) {
    snapshot.entries.set(change.entryId, {
      id: change.entryId,
      title: change.title,
      sections: [change.section],
      createdAt: date,
      updatedAt: date,
    });
  } else if (change.action === "append" && entry) {
    snapshot.entries.set(change.entryId, {
      ...entry,
      sections: [...entry.sections, change.section],
      updatedAt: date,
    });
  } else {
    throw new Error("Invalid knowledge transaction.");
  }
  snapshot.changes.set(change.proposalId, change);
}

function readChangeIndexes(directory: string) {
  const root = path.dirname(directory);
  try {
    for (const candidate of [path.dirname(root), root, directory]) {
      if (!fs.lstatSync(candidate).isDirectory()) throw new Error("Invalid knowledge storage directory.");
    }
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return new Set<number>();
    throw error;
  }

  const indexes = new Set<number>();
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const match = CHANGE_FILENAME.exec(entry.name);
    if (!match) continue;
    const index = Number(match[1]);
    if (!entry.isFile() || index > MAX_CHANGES) throw new Error("Invalid knowledge transaction file.");
    indexes.add(index);
  }
  return indexes;
}

function readSnapshot(directory: string) {
  const indexes = readChangeIndexes(directory);
  const latest = Math.max(0, ...indexes);
  const snapshot = cachedSnapshot?.directory === directory
    ? cachedSnapshot
    : { directory, entries: new Map<string, KnowledgeEntry>(), changes: new Map<string, KnowledgeChange>() };
  if (latest < snapshot.changes.size) throw new Error("Knowledge transaction history changed.");
  if (indexes.size !== latest) {
    // A concurrent publication may have landed during readdir. Confirm that every predecessor exists.
    for (let index = 1; index <= latest; index += 1) {
      if (!indexes.has(index) && !fs.lstatSync(changeFile(directory, index)).isFile()) {
        throw new Error("Invalid knowledge transaction history.");
      }
    }
  }
  while (snapshot.changes.size < latest) {
    const file = changeFile(directory, snapshot.changes.size + 1);
    const handle = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const stats = fs.fstatSync(handle);
      if (!stats.isFile() || stats.size > MAX_CHANGE_BYTES) throw new Error("Invalid knowledge transaction file.");
      applyChange(snapshot, parseChange(fs.readFileSync(handle, "utf8")));
    } finally {
      fs.closeSync(handle);
    }
  }
  cachedSnapshot = snapshot;
  return snapshot;
}

function publishChange(snapshot: KnowledgeSnapshot, change: KnowledgeChange) {
  const { directory } = snapshot;
  const serialized = JSON.stringify(change);
  if (Buffer.byteLength(serialized, "utf8") > MAX_CHANGE_BYTES) {
    throw new KnowledgeError(413, "input_too_large", "The knowledge request is too large.");
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `${randomUUID()}.tmp`);
  const handle = fs.openSync(temporary, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(handle, serialized, "utf8");
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }

    // Publish a complete transaction and claim its sequence number atomically without replacing a concurrent commit.
    const destination = changeFile(directory, snapshot.changes.size + 1);
    try {
      fs.linkSync(temporary, destination);
    } catch (error) {
      if (hasErrorCode(error, "EEXIST")) return false;
      throw error;
    }
    if (process.platform !== "win32") {
      const directoryHandle = fs.openSync(directory, "r");
      try {
        fs.fsyncSync(directoryHandle);
      } finally {
        fs.closeSync(directoryHandle);
      }
    }
    applyChange(snapshot, change);
    return true;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function cleanProposals(now: number) {
  for (const [id, pending] of proposals) {
    if (Date.parse(pending.proposal.expiresAt) <= now) proposals.delete(id);
  }
  for (const [id, cancelled] of cancelledProposals) {
    if (cancelled.expiresAt <= now) cancelledProposals.delete(id);
  }
}

export function getKnowledgeEntry(gateway: string, id: string) {
  return readSnapshot(storeDirectory(gateway)).entries.get(id);
}

export function findKnowledge(gateway: string, query: string) {
  return searchKnowledge(readSnapshot(storeDirectory(gateway)).entries.values(), query);
}

export function proposeKnowledge(gateway: string, draft: Draft): KnowledgeProposal {
  const now = Date.now();
  cleanProposals(now);
  if (proposals.size >= MAX_PROPOSALS) {
    throw new KnowledgeError(503, "storage_busy", "Too many active knowledge proposals. Cancel a proposal or try again later.");
  }
  const directory = storeDirectory(gateway);
  const snapshot = readSnapshot(directory);
  const { matches, duplicates } = matchKnowledge(snapshot.entries.values(), draft.title, draft.content);
  const revisions = new Map(matches.map(({ id }) => [id, snapshot.entries.get(id)?.sections.length ?? 0]));
  const proposal = { ...draft, id: randomUUID(), expiresAt: new Date(now + PROPOSAL_TTL_MS).toISOString(), matches };
  proposals.set(proposal.id, { directory, proposal, revisions, duplicates, changesCount: snapshot.changes.size });
  return proposal;
}

const staleProposal = () => new KnowledgeError(409, "proposal_stale", "Knowledge changed since this proposal. Review a new proposal before saving.");

export function decideKnowledge(gateway: string, decision: Decision) {
  const directory = storeDirectory(gateway);
  const { action, proposalId } = decision;
  cleanProposals(Date.now());

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const snapshot = readSnapshot(directory);
    const committed = snapshot.changes.get(proposalId);
    if (committed) {
      if (action !== committed.action || (action === "append" && decision.targetId !== committed.entryId)) {
        throw staleProposal();
      }
      return { entry: snapshot.entries.get(committed.entryId) };
    }
    const cancelled = cancelledProposals.get(proposalId);
    if (cancelled?.directory === directory) {
      if (action === "cancel") return { cancelled: true };
      throw staleProposal();
    }
    const pending = proposals.get(proposalId);
    if (!pending || pending.directory !== directory) {
      throw new KnowledgeError(410, "proposal_expired", "This knowledge proposal expired. Review a new proposal.");
    }
    if (action === "cancel") {
      proposals.delete(proposalId);
      if (cancelledProposals.size >= MAX_PROPOSALS) {
        const oldest = cancelledProposals.keys().next().value;
        if (oldest) cancelledProposals.delete(oldest);
      }
      cancelledProposals.set(proposalId, { directory, expiresAt: Date.parse(pending.proposal.expiresAt) });
      return { cancelled: true };
    }
    if (action === "append") {
      const revision = pending.revisions.get(decision.targetId);
      if (revision === undefined || revision !== snapshot.entries.get(decision.targetId)?.sections.length) {
        throw staleProposal();
      }
    }
    if (snapshot.changes.size >= MAX_CHANGES) {
      throw new KnowledgeError(507, "knowledge_full", "The Studio knowledge store is full.");
    }

    const { title, content, sources } = pending.proposal;
    if (pending.changesCount !== snapshot.changes.size) {
      const changedIds = new Set([...snapshot.changes.values()].slice(pending.changesCount).map(({ entryId }) => entryId));
      const changedEntries = [...snapshot.entries.values()].filter(({ id }) => changedIds.has(id));
      const { duplicates } = matchKnowledge(changedEntries, title, content);
      if ([...duplicates].some((id) => !pending.duplicates.has(id))) throw staleProposal();
    }

    const section = { content, sources, createdAt: new Date().toISOString() };
    const change: KnowledgeChange = action === "create"
      ? { action, proposalId, entryId: randomUUID(), title, section }
      : { action, proposalId, entryId: decision.targetId, section };
    if (publishChange(snapshot, change)) {
      proposals.delete(proposalId);
      return { entry: snapshot.entries.get(change.entryId) };
    }
  }

  throw new KnowledgeError(503, "storage_busy", "Knowledge is being saved in another session. Try again.");
}
