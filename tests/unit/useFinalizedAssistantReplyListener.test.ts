import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TranscriptEntry, TranscriptEntrySource } from "@/features/agents/state/transcript";
import { useFinalizedAssistantReplyListener } from "@/hooks/useFinalizedAssistantReplyListener";

const assistant = (
  entryId: string,
  source: TranscriptEntrySource,
  confirmed = true,
  timestampMs = 1,
): TranscriptEntry => ({
  entryId,
  source,
  confirmed,
  timestampMs,
  text: `Assistant reply ${entryId}`,
  role: "assistant",
  kind: "assistant",
  sessionKey: "agent:main:main",
  runId: null,
  sequenceKey: timestampMs,
  fingerprint: entryId,
});

const listen = (onReply: Parameters<typeof useFinalizedAssistantReplyListener>[1]) =>
  renderHook(({ transcriptEntries }: { transcriptEntries: TranscriptEntry[] }) => {
    useFinalizedAssistantReplyListener([{ agentId: "main", transcriptEntries }], onReply);
  }, { initialProps: { transcriptEntries: [] as TranscriptEntry[] } });

describe("finalized replies for speech", () => {
  it.each(["history", "legacy"] as const)("keeps restored %s transcripts silent", (source) => {
    const onReply = vi.fn();
    const { rerender } = listen(onReply);
    rerender({ transcriptEntries: [assistant("old-secret", source)] });
    expect(onReply).not.toHaveBeenCalled();
  });

  it.each(["runtime-chat", "runtime-agent"] as const)("speaks a confirmed %s reply once through history refresh", (source) => {
    const onReply = vi.fn();
    const { rerender } = listen(onReply);
    const pending = assistant("pending-turn", source, false, 2);
    const history = assistant("old-secret", "history", true, 1);
    rerender({ transcriptEntries: [history, pending] });
    expect(onReply).not.toHaveBeenCalled();

    const finalized = { ...pending, confirmed: true };
    rerender({ transcriptEntries: [finalized, history] });
    expect(onReply).toHaveBeenCalledExactlyOnceWith({
      agentId: "main", entryId: finalized.entryId, text: finalized.text,
    });

    rerender({ transcriptEntries: [history] });
    rerender({ transcriptEntries: [history, finalized] });
    expect(onReply).toHaveBeenCalledTimes(1);
  });

  it("keeps already visible live output silent on mount and ignores an older replay", () => {
    const onReply = vi.fn();
    const newest = assistant("already-visible", "runtime-chat", true, 2);
    const { rerender } = renderHook(({ transcriptEntries }: { transcriptEntries: TranscriptEntry[] }) => {
      useFinalizedAssistantReplyListener([{ agentId: "main", transcriptEntries }], onReply);
    }, { initialProps: { transcriptEntries: [newest] } });
    rerender({ transcriptEntries: [assistant("older-replay", "runtime-chat", true, 1)] });
    rerender({ transcriptEntries: [newest] });
    expect(onReply).not.toHaveBeenCalled();
  });
});
