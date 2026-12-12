"use client";

import { useEffect, useState } from "react";
import type {
  KanbanMonitorResult,
  KanbanMonitorSelection,
  LoadKanbanRunMonitor,
} from "@/lib/tasks/kanbanMonitor";

const INTERVAL_MS = 3_000;

const entryLabel = { lifecycle: "Run", assistant: "Worker output", tool: "Tool" };
const formatTime = (timestamp: number) => new Date(timestamp).toLocaleTimeString();
const selectionKey = (selection: KanbanMonitorSelection) => `${selection.id}:${selection.runId}`;

type ReadState = {
  load: LoadKanbanRunMonitor;
  selection: KanbanMonitorSelection | null;
  result: KanbanMonitorResult | null;
};

export function KanbanRunMonitor({ agentId, agentName, load }: {
  agentId: string;
  agentName: string;
  load: LoadKanbanRunMonitor | null;
}) {
  const [choice, setChoice] = useState<{ load: LoadKanbanRunMonitor; selection: KanbanMonitorSelection } | null>(null);
  const selection = choice?.load === load ? choice.selection : null;
  const [read, setRead] = useState<ReadState | null>(null);

  useEffect(() => {
    if (!load) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let result: KanbanMonitorResult | null = null;
      try {
        result = await load(agentId, selection);
      } catch {
        // Clear any displayed run after a failed read. A later poll can recover.
      }
      if (closed) return;
      setRead({ load, selection, result });
      timer = setTimeout(poll, INTERVAL_MS);
    };
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [agentId, load, selection]);

  const options = read?.load === load ? read.result?.runs ?? [] : [];
  const current = load && read?.load === load && read.selection === selection ? read : null;
  const snapshot = current?.result?.snapshot;
  const status = !load ? "Native Kanban monitoring is unavailable."
    : !current ? "Checking for an active run…"
    : !current.result ? "Could not read the Kanban run. Retrying…"
    : !snapshot && selection ? "The selected run is no longer active."
    : !snapshot ? "No active Kanban run for this agent."
    : null;
  const terminalStatus = snapshot?.transcript === "waiting" ? "Waiting for a verified worker session."
    : snapshot?.transcript === "unavailable" ? "Could not read the worker session."
    : "No terminal output recorded for this run.";

  return (
    <section aria-label="Kanban run monitor" className="flex h-full flex-col bg-[#10181b] text-[#d9e8e4]">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#314645] px-5 py-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#a3beb8]">{agentName}{current?.result ? ` · ${current.result.board}` : ""}</p>
          <h2 className="mt-1 break-words text-lg font-semibold">{snapshot?.title ?? "Kanban activity"}</h2>
          {snapshot ? <p className="mt-1 font-mono text-xs text-[#a3beb8]">Run {snapshot.runId} · Running</p> : null}
        </div>
        {options.length > 1 || selection ? (
          <label className="text-xs text-[#a3beb8]">
            Active run
            <select
              className="mt-1 block max-w-60 rounded border border-[#42625c] bg-[#182528] px-2 py-1 text-[#d9e8e4]"
              value={selection ? selectionKey(selection) : ""}
              onChange={(event) => {
                const selection = options.find((run) => selectionKey(run) === event.target.value);
                setChoice(load && selection ? { load, selection } : null);
              }}
            >
              <option value="">Newest active run</option>
              {selection && !options.some((run) => selectionKey(run) === selectionKey(selection)) ? (
                <option value={selectionKey(selection)}>Run {selection.runId}</option>
              ) : null}
              {options.map((run) => <option key={selectionKey(run)} value={selectionKey(run)}>{run.title} · {run.runId}</option>)}
            </select>
          </label>
        ) : null}
      </header>
      {status ? <p role="status" className="px-5 py-6 text-sm text-[#a3beb8]">{status}</p> : null}
      {snapshot ? (
        <div className="grid min-h-0 flex-1 grid-rows-2 sm:grid-cols-2 sm:grid-rows-1">
          <section aria-label="Run timeline" className="min-h-0 overflow-auto border-[#314645] px-5 py-4 sm:border-r">
            <h3 className="mb-3 text-sm font-semibold">Timeline</h3>
            {snapshot.entries.length ? (
              <ol className="space-y-3">
                {snapshot.entries.map((entry, index) => (
                  <li key={`${entry.timestamp}-${index}`} className="border-l border-[#42625c] pl-3">
                    <p className="font-mono text-xs text-[#a3beb8]">{formatTime(entry.timestamp)} · {entryLabel[entry.kind]}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm">{entry.text}</p>
                  </li>
                ))}
              </ol>
            ) : <p className="text-sm text-[#a3beb8]">Waiting for run activity.</p>}
          </section>
          <section aria-label="Terminal output" className="min-h-0 overflow-auto border-t border-[#314645] bg-[#0b1113] px-5 py-4 sm:border-t-0">
            <h3 className="mb-3 text-sm font-semibold">Terminal</h3>
            {snapshot.terminal.length ? (
              <ol className="space-y-4 font-mono text-sm">
                {snapshot.terminal.map((output, index) => (
                  <li key={`${output.timestamp}-${index}`} className="border-b border-[#314645] pb-3">
                    <p className="mb-1 text-xs text-[#a3beb8]">{formatTime(output.timestamp)}{output.exitCode === null ? "" : ` · Exit ${output.exitCode}`}</p>
                    <pre className="whitespace-pre-wrap break-words text-[#b6ded0]">{output.text}</pre>
                  </li>
                ))}
              </ol>
            ) : <p className="text-sm text-[#a3beb8]">{terminalStatus}</p>}
          </section>
        </div>
      ) : null}
    </section>
  );
}
