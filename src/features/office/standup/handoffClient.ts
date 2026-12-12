import { t } from "@/i18n";

import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import { fetchJson } from "@/lib/http";
import { isNativeBoard, isStandupNativeTaskId, type StandupActionSource, type StandupHandoff } from "@/lib/office/standup/handoff";
import { createGatewayTask, listGatewayTasks } from "@/lib/tasks/gateway";

const HANDOFF_ROUTE = "/api/office/standup/handoff";

export type NativeHandoffTarget = { board: string; backendScope: string };

export function getStandupHandoffHello(client: GatewayClient) {
  const hello = client.getLastHello();
  const methods = hello?.features?.methods ?? [];
  return hello?.adapterType === "hermes-agent" && hello.nativeOperationScope &&
    methods.includes("tasks.list") && methods.includes("tasks.create") && methods.includes("agents.list") ? hello : null;
}

export async function readStandupHandoffTarget(client: GatewayClient): Promise<NativeHandoffTarget> {
  const hello = getStandupHandoffHello(client);
  if (!hello?.nativeOperationScope) throw new Error(t("Native Hermes Kanban is unavailable on this connection."));
  const { board, tasks } = await listGatewayTasks(client, { includeArchived: false, refreshBoard: true });
  if (!isNativeBoard(board) || !Array.isArray(tasks) || client.getLastHello() !== hello) {
    throw new Error(t("Could not verify the current Hermes Kanban board."));
  }
  return { board, backendScope: hello.nativeOperationScope };
}

export async function readStandupHandoffs(gatewayUrl: string, meetingId: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ meetingId });
  const { handoffs } = await fetchJson<{ handoffs: StandupHandoff[] }>(`${HANDOFF_ROUTE}?${query}`, {
    cache: "no-store",
    headers: { "X-Studio-Standup-Gateway": gatewayUrl },
    signal,
  });
  return handoffs;
}

export async function transferStandupAction({
  client, gatewayUrl, meetingId, source, title, target,
}: {
  client: GatewayClient;
  gatewayUrl: string;
  meetingId: string;
  source: StandupActionSource;
  title: string;
  target: NativeHandoffTarget;
}): Promise<StandupHandoff> {
  const hello = getStandupHandoffHello(client);
  if (!hello) throw new Error(t("Native Hermes Kanban is unavailable on this connection."));

  const [verified, roster] = await Promise.all([
    readStandupHandoffTarget(client),
    client.call<{ agents: Array<{ id: string }> }>("agents.list", { refresh: true }),
  ]);
  if (verified.board !== target.board || verified.backendScope !== target.backendScope || client.getLastHello() !== hello) {
    throw new Error(t("The Kanban target changed. Refresh the handoff before transferring this action."));
  }
  if (!Array.isArray(roster.agents) || !roster.agents.some((agent) => agent.id === source.profileId)) {
    throw new Error(t("The source profile is no longer available on this Hermes backend."));
  }

  const params = { meetingId, sourceId: source.id, ...target };
  const headers = { "Content-Type": "application/json" };
  const { handoff } = await fetchJson<{ handoff: StandupHandoff }>(HANDOFF_ROUTE, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...params, gatewayUrl, title }),
  });
  if (client.getLastHello() !== hello || handoff.profileId !== source.profileId ||
      handoff.board !== target.board || handoff.backendScope !== target.backendScope ||
      handoff.meetingId !== meetingId || handoff.sourceId !== source.id) {
    throw new Error(t("The Kanban target changed. Refresh the handoff before transferring this action."));
  }
  if (handoff.taskId) return handoff;
  const task = await createGatewayTask(client, {
    title: handoff.title,
    description: handoff.description,
    assignedAgentId: handoff.profileId,
    status: "inbox",
  }, handoff.board, handoff.idempotencyKey);
  if (!isStandupNativeTaskId(task?.id, handoff.board) || task.assignedAgentId !== handoff.profileId) {
    throw new Error(t("Hermes did not confirm a task on the saved board with the selected profile."));
  }

  const result = await fetchJson<{ handoff: StandupHandoff }>(HANDOFF_ROUTE, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ ...params, taskId: task.id }),
  });
  if (result.handoff.taskId !== task.id || result.handoff.idempotencyKey !== handoff.idempotencyKey) {
    throw new Error(t("Studio could not confirm the saved Kanban task."));
  }
  return result.handoff;
}
