import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isUpstreamAllowed } from "../../../../server/gateway-proxy";
import { kanbanRequest } from "../../../../server/hermes-agent/kanban";
import { backendIdentity } from "../../../../server/hermes-agent/replay";
import { loadUpstreamGatewaySettings } from "../../../../server/studio-settings";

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
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = path.join(dir, `.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flush: true });
    // Publishing the completed file with a hard link prevents another request
    // from replacing a plan or observing a half-written JSON file.
    fs.linkSync(temporary, file);
    syncPublishedPath(dir);
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const saved = readJson<T>(file);
    if (!saved) throw new Error("The existing stand-up handoff could not be read.");
    syncPublishedPath(dir);
    return saved;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function syncPublishedPath(directory: string) {
  if (process.platform === "win32") return;
  const stateDirectory = resolveStateDir();
  for (let dir = directory; ; dir = path.dirname(dir)) {
    const fd = fs.openSync(dir, "r");
    try { fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    if (dir === stateDirectory || dir === path.dirname(dir)) return;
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

export async function confirmStandupHandoff({
  meetingId, sourceId, board, backendScope, taskId,
}: Pick<StandupHandoff, "meetingId" | "sourceId" | "board" | "backendScope"> & { taskId: string }): Promise<StandupHandoff> {
  const file = planPath(meetingId, sourceId);
  const plan = readJson<StandupHandoffPlan>(file);
  if (!plan || plan.board !== board || plan.backendScope !== backendScope) {
    throw new Error("This task does not match the saved stand-up handoff target.");
  }
  const saved = withReceipt(file, plan);
  if (saved.taskId) {
    if (saved.taskId !== taskId) throw new Error("This action already has a different Kanban task.");
    return saved;
  }
  const gateway = loadUpstreamGatewaySettings();
  if (gateway.adapterType !== "hermes-agent" || !isUpstreamAllowed(gateway.url, gateway.adapterType) ||
      backendIdentity(gateway.url, "") !== plan.backendScope) {
    throw new Error("Reconnect to the original Hermes backend to verify this task.");
  }
  type NativeTask = { id: string; idempotency_key: string; title: string; body: string; assignee: string };
  let matches: NativeTask[];
  try {
    const boardData = await kanbanRequest({
      wsUrl: gateway.url,
      token: gateway.token,
      path: `/board?board=${encodeURIComponent(board)}&include_archived=true`,
      includeErrorDetail: false,
    }) as { columns: Array<{ tasks: NativeTask[] }> };
    matches = boardData.columns.flatMap((column) => column.tasks).filter((task) => task.idempotency_key === plan.idempotencyKey);
  } catch {
    throw new Error("Could not verify the task on the saved Hermes Kanban board. Retry the transfer to check again.");
  }
  const task = matches[0];
  if (matches.length !== 1 || `kanban:${board}:${task.id}` !== taskId || task.title !== plan.title ||
      task.body !== plan.description || task.assignee !== plan.profileId) {
    throw new Error("Hermes did not confirm the requested stand-up task on the saved board.");
  }
  const receipt = writeOnce(`${file}.receipt`, { taskId });
  if (receipt.taskId !== taskId) throw new Error("This action already has a different Kanban task.");
  return { ...plan, taskId: receipt.taskId };
}
