"use client";

import { useEffect, useRef } from "react";
import type { TranscriptEntry } from "@/features/agents/state/transcript";

type AgentReplyListenerItem = {
  agentId: string;
  transcriptEntries?: TranscriptEntry[];
};

type LastAssistantEntry = {
  entryId: string;
  timestampMs: number | null;
  text: string;
};

const resolveLatestLiveAssistantEntry = (
  entries: TranscriptEntry[] | undefined
): LastAssistantEntry | null => {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (!entry) continue;
    if (entry.role !== "assistant" || entry.kind !== "assistant") continue;
    // Both history hydration and the legacy output-lines rebuild mark old
    // entries confirmed. They must never start speech or send text upstream.
    if (entry.source !== "runtime-chat" && entry.source !== "runtime-agent") continue;
    if (!entry.confirmed || !entry.text.trim()) continue;
    return {
      entryId: entry.entryId,
      timestampMs: entry.timestampMs,
      text: entry.text,
    };
  }
  return null;
};

export const useFinalizedAssistantReplyListener = (
  agents: AgentReplyListenerItem[],
  onReply: (event: { agentId: string; entryId: string; text: string }) => void
) => {
  const latestByAgentIdRef = useRef(new Map<string, LastAssistantEntry>());
  const primedRef = useRef(false);

  useEffect(() => {
    const previousByAgentId = latestByAgentIdRef.current;
    const nextByAgentId = new Map<string, LastAssistantEntry>();

    for (const agent of agents) {
      const previous = previousByAgentId.get(agent.agentId);
      const latest = resolveLatestLiveAssistantEntry(agent.transcriptEntries);
      const isOlder = previous?.timestampMs != null && latest?.timestampMs != null &&
        latest.timestampMs < previous.timestampMs;
      if (!latest || isOlder) {
        if (previous) nextByAgentId.set(agent.agentId, previous);
        continue;
      }
      nextByAgentId.set(agent.agentId, latest);
      if (!primedRef.current || previous?.entryId === latest.entryId) continue;
      onReply({
        agentId: agent.agentId,
        entryId: latest.entryId,
        text: latest.text,
      });
    }

    latestByAgentIdRef.current = nextByAgentId;
    primedRef.current = true;
  }, [agents, onReply]);
};
