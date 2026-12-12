// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { GET, PATCH, POST } from "@/app/api/office/standup/handoff/route";
import { readStandupHandoffs, transferStandupAction } from "@/features/office/standup/handoffClient";
import { GatewayClient } from "@/lib/gateway/GatewayClient";
import { getStandupActionSources } from "@/lib/office/standup/handoff";
import { getStandupGatewayKey } from "@/lib/office/standup/handoff-store";
import { saveStandupMeeting } from "@/lib/office/standup/store";
import type { StandupMeeting } from "@/lib/office/standup/types";

const gatewayUrl = "ws://fixture.invalid";
const backendScope = "a".repeat(64);
const target = { board: "product", backendScope };
const meetingId = "fixture-meeting";
const meeting: StandupMeeting = {
  id: meetingId,
  handoffGatewayKey: getStandupGatewayKey(gatewayUrl)!,
  phase: "complete",
  trigger: "manual",
  startedAt: "2026-12-12T09:00:00Z",
  updatedAt: "2026-12-12T09:05:00Z",
  completedAt: "2026-12-12T09:05:00Z",
  scheduledFor: null,
  currentSpeakerAgentId: null,
  speakerStartedAt: null,
  speakerDurationMs: 5000,
  participantOrder: ["real-profile"],
  arrivedAgentIds: ["real-profile"],
  cards: [{
    agentId: "real-profile", agentName: "Display Name", currentTask: "Preparing release",
    blockers: ["Integration tests fail"], speech: "", recentCommits: [], activeTickets: [],
    manualNotes: [], sourceStates: [],
  }],
};
const [work, blocker] = getStandupActionSources(meeting);

let stateDir: string;
let failReceipt: boolean;

beforeEach(() => {
  failReceipt = false;
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-standup-handoff-"));
  vi.stubEnv("HERMES_STATE_DIR", stateDir);
  saveStandupMeeting(meeting);
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const request = new Request(`http://localhost${url}`, init);
    if (request.method === "GET") return GET(request);
    if (request.method === "POST") return POST(request);
    if (request.method === "PATCH") {
      if (failReceipt) return Promise.reject(new Error("Confirmation response lost"));
      return PATCH(request);
    }
    throw new Error(`Unexpected fixture request ${request.method}`);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fs.rmSync(stateDir, { recursive: true, force: true });
});

function fixtureGateway(nativeTasks = new Map<string, string>(), board = target.board, profile = work.profileId, scope = target.backendScope) {
  const client = new GatewayClient();
  const calls: Array<{ board: string; idempotencyKey: string; title: string; status: string }> = [];
  vi.spyOn(client, "getLastHello").mockReturnValue({
    type: "hello-ok", protocol: 3, adapterType: "hermes-agent", nativeOperationScope: scope,
    features: { methods: ["tasks.list", "tasks.create", "agents.list"] },
  });
  vi.spyOn(client, "call").mockImplementation(async (method, input) => {
    if (method === "tasks.list") return { board, tasks: [] };
    if (method === "agents.list") return { agents: [{ id: profile }] };
    if (method !== "tasks.create") throw new Error(`Unexpected method ${method}`);
    const params = input as typeof calls[number] & { assignedAgentId: string; description: string };
    calls.push(params);
    expect(params.board).toBe(board);
    expect(params.assignedAgentId).toBe("real-profile");
    const pending = await readStandupHandoffs(gatewayUrl, meetingId);
    expect(pending.some((entry) => entry.idempotencyKey === params.idempotencyKey)).toBe(true);
    const id = nativeTasks.get(params.idempotencyKey) ?? `kanban:${board}:t_${nativeTasks.size + 1}`;
    nativeTasks.set(params.idempotencyKey, id);
    return { id, assignedAgentId: params.assignedAgentId, title: params.title, description: params.description };
  });
  return { client, calls, nativeTasks };
}

it("keeps a durable key and task across a lost confirmation, restarted browser and replay", async () => {
  const first = fixtureGateway();
  const action = { gatewayUrl, meetingId, title: "Verify the release", source: work, target };
  expect(await readStandupHandoffs(gatewayUrl, meetingId)).toEqual([]);
  expect(first.calls).toEqual([]);

  failReceipt = true;
  await expect(transferStandupAction({ ...action, client: first.client })).rejects.toThrow("Confirmation response lost");
  expect(first.calls).toMatchObject([{ title: action.title, status: "inbox" }]);
  expect(await readStandupHandoffs(gatewayUrl, meetingId)).toMatchObject([{ taskId: null, board: "product" }]);

  const restarted = fixtureGateway(first.nativeTasks);
  failReceipt = false;
  const saved = await transferStandupAction({ ...action, client: restarted.client });
  expect(saved).toMatchObject({ taskId: "kanban:product:t_1", profileId: "real-profile" });
  expect(saved.description).toContain("Preparing release");
  expect(restarted.calls[0].idempotencyKey).toBe(first.calls[0].idempotencyKey);
  expect(restarted.nativeTasks.size).toBe(1);

  const repeated = await transferStandupAction({ ...action, client: restarted.client });
  expect(repeated).toEqual(saved);
  expect(restarted.calls).toHaveLength(1);

  const second = await transferStandupAction({ ...action, client: restarted.client, source: blocker, title: "Fix the failing integration tests" });
  expect(second).toMatchObject({ taskId: "kanban:product:t_2" });
  expect(second.idempotencyKey).not.toBe(saved.idempotencyKey);
  expect(await readStandupHandoffs(gatewayUrl, meetingId)).toHaveLength(2);
});

it("refuses a replay on a changed board or backend and skips profiles absent from the roster", async () => {
  const first = fixtureGateway();
  const action = { gatewayUrl, meetingId, title: "Verify the release", source: work, target };
  failReceipt = true;
  await expect(transferStandupAction({ ...action, client: first.client })).rejects.toThrow("Confirmation response lost");

  const otherBoard = fixtureGateway(new Map(), "different-board");
  await expect(transferStandupAction({
    ...action, client: otherBoard.client, target: { ...target, board: "different-board" },
  })).rejects.toThrow("original Hermes backend and Kanban board");
  expect(otherBoard.calls).toEqual([]);

  const otherScope = "b".repeat(64);
  const otherBackend = fixtureGateway(new Map(), target.board, work.profileId, otherScope);
  await expect(transferStandupAction({
    ...action, client: otherBackend.client, target: { ...target, backendScope: otherScope },
  })).rejects.toThrow("original Hermes backend and Kanban board");
  expect(otherBackend.calls).toEqual([]);

  const renamed = fixtureGateway(new Map(), target.board, "Display Name");
  await expect(transferStandupAction({ ...action, client: renamed.client, source: blocker })).rejects.toThrow("no longer available");
  expect(renamed.calls).toEqual([]);
  expect(await readStandupHandoffs(gatewayUrl, meetingId)).toHaveLength(1);
});

it("rejects unfinished and wrong-gateway meetings before a task write", async () => {
  const { client, calls } = fixtureGateway();
  const action = { client, gatewayUrl, meetingId, title: "Verify the release", source: work, target };
  await expect(transferStandupAction({ ...action, gatewayUrl: "ws://other.invalid" })).rejects.toThrow("current gateway");
  saveStandupMeeting({ ...meeting, phase: "in_progress", completedAt: null });
  await expect(transferStandupAction(action)).rejects.toThrow("completed stand-up");
  expect(calls).toEqual([]);
});
