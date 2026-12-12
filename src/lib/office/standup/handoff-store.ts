import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { resolveStateDir } from "@/lib/hermes/paths";
import type { StandupHandoff } from "@/lib/office/standup/handoff";
import { normalizeGatewayKey } from "@/lib/studio/settings";

type StandupHandoffPlan = Omit<StandupHandoff, "taskId">;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function getStandupGatewayKey(gatewayUrl: unknown): string | null {
  const gateway = normalizeGatewayKey(gatewayUrl);
  return gateway ? digest(gateway) : null;
}

export function getStandupIdempotencyKey(meetingId: string, sourceId: string) {
  return `standup_${digest(JSON.stringify([meetingId, sourceId]))}`;
}

const meetingDirectory = (meetingId: string) =>
  path.join(resolveStateDir(), "hermes3d", "standup-handoff", digest(meetingId));

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function writeOnce<T>(file: string, value: T): T {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temporary = path.join(dir, `.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flush: true });
    // Publishing the completed file with a hard link prevents another request
    // from replacing a plan or observing a half-written JSON file.
    fs.linkSync(temporary, file);
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const saved = readJson<T>(file);
    if (!saved) throw new Error("The existing stand-up handoff could not be read.");
    return saved;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

const planPath = (meetingId: string, sourceId: string) =>
  path.join(meetingDirectory(meetingId), `${digest(sourceId)}.plan.json`);

function withReceipt(file: string, plan: StandupHandoffPlan): StandupHandoff {
  const receipt = readJson<{ taskId: string }>(`${file}.receipt`);
  return { ...plan, taskId: receipt?.taskId ?? null };
}

export function listStandupHandoffs(meetingId: string): StandupHandoff[] {
  const dir = meetingDirectory(meetingId);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((entry) => entry.endsWith(".plan.json")).map((entry) => {
    const file = path.join(dir, entry);
    const plan = readJson<StandupHandoffPlan>(file);
    if (!plan) throw new Error("The stand-up handoff plan could not be read.");
    return withReceipt(file, plan);
  });
}

export function prepareStandupHandoff(plan: StandupHandoffPlan): StandupHandoff {
  const file = planPath(plan.meetingId, plan.sourceId);
  return withReceipt(file, writeOnce(file, plan));
}

export function confirmStandupHandoff({
  meetingId, sourceId, board, backendScope, taskId,
}: Pick<StandupHandoff, "meetingId" | "sourceId" | "board" | "backendScope"> & { taskId: string }): StandupHandoff {
  const file = planPath(meetingId, sourceId);
  const plan = readJson<StandupHandoffPlan>(file);
  if (!plan || plan.board !== board || plan.backendScope !== backendScope) {
    throw new Error("This task does not match the saved stand-up handoff target.");
  }
  const receipt = writeOnce(`${file}.receipt`, { taskId });
  if (receipt.taskId !== taskId) throw new Error("This action already has a different Kanban task.");
  return { ...plan, taskId: receipt.taskId };
}
