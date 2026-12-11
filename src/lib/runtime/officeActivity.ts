import type { EventFrame } from "@/lib/gateway/GatewayClient";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Synthetic lifecycle frames drive desk animations without creating chat runs. */
export const isObservationalLifecycleFrame = (event: EventFrame): boolean => {
  if (event.event !== "agent" || !isRecord(event.payload)) return false;
  const { data, runId } = event.payload;
  const source = isRecord(data) && typeof data.source === "string" ? data.source.trim() : "";
  return source === "kanban-activity" ||
    source === "office-activity" ||
    (typeof runId === "string" && runId.trim().startsWith("kanban-activity:"));
};
