import type { GatewayClient } from "@/lib/gateway/GatewayClient";

export type KanbanMonitorSelection = { id: string; runId: string };

type KanbanMonitorRun = KanbanMonitorSelection & { taskId: string; title: string };

export type KanbanMonitorSnapshot = KanbanMonitorRun & {
  transcript: "waiting" | "available" | "unavailable";
  entries: { kind: "lifecycle" | "assistant" | "tool"; text: string; timestamp: number }[];
  terminal: { text: string; timestamp: number; exitCode: number | null }[];
};

export type KanbanMonitorResult = {
  agentId: string;
  board: string;
  runs: KanbanMonitorRun[];
  snapshot: KanbanMonitorSnapshot | null;
};

export type LoadKanbanRunMonitor = (
  agentId: string,
  selection: KanbanMonitorSelection | null,
) => Promise<KanbanMonitorResult>;

export async function getKanbanRunMonitor(
  client: GatewayClient,
  agentId: string,
  selection: KanbanMonitorSelection | null,
): Promise<KanbanMonitorResult> {
  const result = await client.call<KanbanMonitorResult>("tasks.runMonitor", { agentId, selection });
  const snapshot = result?.snapshot;
  if (result?.agentId !== agentId || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(result.board) ||
      !Array.isArray(result.runs) || (snapshot && (
        snapshot.id !== `kanban:${result.board}:${snapshot.taskId}` ||
        !result.runs.some((run) => run.id === snapshot.id && run.runId === snapshot.runId) ||
        (selection && (snapshot.id !== selection.id || snapshot.runId !== selection.runId))
      ))) {
    throw new Error("Hermes did not confirm the requested Kanban run.");
  }
  return result;
}
