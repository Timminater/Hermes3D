"use client";

import { formatLocale, t } from "@/i18n";

import { useMemo, useState } from "react";

import type { AgentState } from "@/features/agents/state/store";
import type { RunRecord, RunTriggerKind } from "@/features/office/hooks/useRunLog";

const formatClockTime = (timestampMs: number) =>
  new Date(timestampMs).toLocaleTimeString(formatLocale() ?? [], {
    hour: "2-digit",
    minute: "2-digit",
  });

const formatDuration = (startedAt: number, endedAt: number | null) => {
  const deltaMs = Math.max(0, (endedAt ?? Date.now()) - startedAt);
  const seconds = Math.floor(deltaMs / 1000);
  if (!endedAt) return t("{seconds}s running", { seconds: Math.max(1, seconds) });
  if (seconds < 60) return t("{seconds}s", { seconds });
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return remainingSeconds > 0 ? t("{minutes}m {seconds}s", { minutes, seconds: remainingSeconds }) : t("{minutes}m", { minutes });
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? t("{hours}h {minutes}m", { hours, minutes: remainingMinutes }) : t("{hours}h", { hours });
};

const TRIGGER_LABELS: Record<RunTriggerKind, string> = {
  user: "USER",
  heartbeat: "HEARTBEAT",
  cron: "CRON",
};

export function HistoryPanel({
  runs,
  agents,
  onSelectAgent,
}: {
  runs: RunRecord[];
  agents: AgentState[];
  onSelectAgent: (agentId: string) => void;
}) {
  const [agentFilter, setAgentFilter] = useState("all");
  const [triggerFilter, setTriggerFilter] = useState<"all" | RunTriggerKind>("all");

  const filteredRuns = useMemo(() => {
    return runs.filter((run) => {
      if (agentFilter !== "all" && run.agentId !== agentFilter) return false;
      if (triggerFilter !== "all" && run.trigger !== triggerFilter) return false;
      return true;
    });
  }, [agentFilter, runs, triggerFilter]);

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div className="border-b border-cyan-500/10 px-4 py-3">
        <div className="font-mono text-[11px] uppercase tracking-[0.22em] text-white/70">
          {t("Audit Log")}
        </div>
        <div className="mt-1 font-mono text-[11px] text-white/40">
          {t("This session only. Lifecycle events are captured live from HQ.")}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 border-b border-cyan-500/10 px-4 py-3">
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
            {t("Agent")}
          </span>
          <select
            value={agentFilter}
            onChange={(event) => setAgentFilter(event.target.value)}
            className="rounded border border-white/10 bg-black/50 px-2 py-2 font-mono text-[11px] text-white/80 outline-none"
          >
            <option value="all">{t("All agents")}</option>
            {agents.map((agent) => (
              <option key={agent.agentId} value={agent.agentId}>
                {agent.name || agent.agentId}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
            {t("Trigger")}
          </span>
          <select
            value={triggerFilter}
            onChange={(event) => setTriggerFilter(event.target.value as "all" | RunTriggerKind)}
            className="rounded border border-white/10 bg-black/50 px-2 py-2 font-mono text-[11px] text-white/80 outline-none"
          >
            <option value="all">{t("All triggers")}</option>
            <option value="user">{t("User")}</option>
            <option value="heartbeat">{t("Heartbeat")}</option>
            <option value="cron">{t("Cron")}</option>
          </select>
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {filteredRuns.length === 0 ? (
          <div className="px-2 py-6 font-mono text-[11px] text-white/35">
            {t("No run records yet for this session.")}
          </div>
        ) : (
          filteredRuns.map((run) => {
            const isRunning = run.endedAt === null;
            return (
              <button
                key={run.runId}
                type="button"
                onClick={() => onSelectAgent(run.agentId)}
                className="mb-2 flex w-full flex-col rounded border border-white/8 bg-white/[0.03] px-3 py-3 text-left transition-colors hover:border-cyan-400/25 hover:bg-cyan-500/[0.05]"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      isRunning
                        ? "bg-amber-400"
                        : run.outcome === "error"
                          ? "bg-rose-400"
                          : "bg-emerald-400"
                    }`}
                  />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-white/85">
                    {run.agentName}
                  </span>
                  <span className="rounded border border-cyan-500/20 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-200">
                    {t(TRIGGER_LABELS[run.trigger])}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-white/38">
                  <div>
                    <div>{t("Started")}</div>
                    <div className="mt-1 text-[11px] text-white/75">{formatClockTime(run.startedAt)}</div>
                  </div>
                  <div>
                    <div>{t("Duration")}</div>
                    <div className="mt-1 text-[11px] text-white/75">
                      {formatDuration(run.startedAt, run.endedAt)}
                    </div>
                  </div>
                  <div>
                    <div>{t("Outcome")}</div>
                    <div className="mt-1 text-[11px] text-white/75">
                      {isRunning ? t("Running") : run.outcome === "error" ? t("Error") : t("Completed")}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
