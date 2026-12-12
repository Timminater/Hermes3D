import type { AgentState } from "@/features/agents/state/store";
import type { OfficeAgent } from "@/features/retro-office/core/types";

const stringToColor = (str: string) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const c = (hash & 0x00ffffff).toString(16).toUpperCase();
  return "#" + "00000".substring(0, 6 - c.length) + c;
};

const ITEMS = [
  "globe",
  "books",
  "coffee",
  "palette",
  "camera",
  "waveform",
  "shield",
  "fire",
  "plant",
  "laptop",
];
const getDeterministicItem = (id: string) => {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash);
  }
  return ITEMS[Math.abs(hash) % ITEMS.length];
};

export const mapAgentToOffice = (agent: AgentState): OfficeAgent => {
  if (agent.status === "error") {
    return {
      id: agent.agentId,
      name: agent.name || "Unknown",
      subtitle: agent.role ?? null,
      status: "error",
      color: stringToColor(agent.agentId),
      item: getDeterministicItem(agent.agentId),
      avatarProfile: agent.avatarProfile ?? null,
    };
  }
  const isWorking = agent.status === "running" || Boolean(agent.runId);
  return {
    id: agent.agentId,
    name: agent.name || "Unknown",
    subtitle: agent.role ?? null,
    status: isWorking ? "working" : "idle",
    color: stringToColor(agent.agentId),
    item: getDeterministicItem(agent.agentId),
    avatarProfile: agent.avatarProfile ?? null,
  };
};

export const mapRemotePresenceAgentToOffice = (agent: {
  agentId: string;
  name: string;
  state: "idle" | "working" | "meeting" | "error";
}): OfficeAgent => {
  const stableId = `remote:${agent.agentId}`;
  const isWorking = agent.state === "working" || agent.state === "meeting";
  return {
    id: stableId,
    name: agent.name || "Unknown",
    status: agent.state === "error" ? "error" : isWorking ? "working" : "idle",
    color: stringToColor(stableId),
    item: getDeterministicItem(stableId),
    avatarProfile: null,
  };
};

export function filterOfficeSceneAgents(
  localAgents: OfficeAgent[],
  remoteAgents: OfficeAgent[],
  hiddenProfileIds: ReadonlySet<string>,
): OfficeAgent[] {
  return [
    ...localAgents.filter((agent) => !hiddenProfileIds.has(agent.id)),
    ...remoteAgents,
  ];
}
