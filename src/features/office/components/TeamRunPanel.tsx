"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatLocale, t, tError } from "@/i18n";
import { resolveAgentsListFromHelloSnapshot } from "@/features/agents/operations/agentFleetHydration";
import type { AgentStoreSeed } from "@/features/agents/state/store";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";
import { GatewayResponseError } from "@/lib/gateway/errors";
import { randomUUID } from "@/lib/uuid";

const METHODS = ["team.runs.start", "team.runs.list", "team.runs.get", "team.runs.wait", "team.runs.cancel"];
const MAX_MEMBERS = 6;
const MAX_TEXT = 4_000;

const LABELS = {
  running: "Running",
  stopping: "Stopping",
  completed: "Completed",
  partial: "Partially completed",
  failed: "Failed",
  cancelled: "Cancelled",
  timed_out: "Timed out",
  interrupted: "Interrupted",
} as const;

type RunStatus = keyof typeof LABELS;
type Assignment = { agentId: string; task: string };
type Submission = { idempotencyKey: string; goal: string; assignments: Assignment[] };
type TeamRunSummary = {
  runId: string;
  goal: string;
  status: RunStatus;
  createdAt: number;
};
type TeamRun = TeamRunSummary & {
  members: (Assignment & {
    runId: string;
    agentName: string;
    status: RunStatus;
    response?: string;
    responseTruncated?: boolean;
    error?: string;
  })[];
};

type Props = {
  client: Pick<GatewayClient, "call" | "getLastHello">;
  status: GatewayStatus;
  agents: readonly AgentStoreSeed[];
  eligibleAgentIds?: ReadonlySet<string>;
};

const controls = "w-full rounded-md border border-white/15 bg-[#0b1119] px-2.5 py-2 text-sm text-slate-100";
const button = "rounded-md border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-sm text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-40";
const emptyAssignment = () => ({ agentId: "", task: "", rowId: randomUUID() });

function errorMessage(error: unknown) {
  return error instanceof Error ? tError(error.message) : t("The team run request failed.");
}

export function TeamRunPanel({ client, status, agents, eligibleAgentIds }: Props) {
  const scope = client.getLastHello()?.teamRunConnectionScope;
  return <TeamRunContent key={scope ?? ""} client={client} status={status} agents={agents} eligibleAgentIds={eligibleAgentIds} />;
}

function TeamRunContent({ client, status, agents, eligibleAgentIds }: Props) {
  const hello = status === "connected" ? client.getLastHello() : null;
  const methods = hello?.features?.methods ?? [];
  const supported = hello?.adapterType === "hermes" && METHODS.every((method) => methods.includes(method));
  const primaryId = resolveAgentsListFromHelloSnapshot(hello?.snapshot)?.defaultId ?? "hermes";
  const specialists = agents.filter((agent) => agent.agentId !== primaryId && (!eligibleAgentIds || eligibleAgentIds.has(agent.agentId)));
  const [goal, setGoal] = useState("");
  const [rows, setRows] = useState(() => [emptyAssignment(), emptyAssignment()]);
  const [recent, setRecent] = useState<TeamRunSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const [detail, setDetail] = useState<TeamRun | null>(null);
  const [pollError, setPollError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [pending, setPending] = useState<Submission | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const sending = useRef(false);
  const activeRunId = recent?.some(({ runId }) => runId === selectedId) ? selectedId : recent?.[0]?.runId;

  useEffect(() => {
    if (!supported) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const { runs } = await client.call<{ runs: TeamRunSummary[] }>("team.runs.list", { limit: 10 });
        if (stopped) return;
        setRecent(runs);
        const runId = runs.some((run) => run.runId === selectedId) ? selectedId : runs[0]?.runId;
        const selected = runId && (await client.call<{ run: TeamRun }>("team.runs.get", { runId })).run;
        if (stopped) return;
        setDetail(selected || null);
        setPollError(undefined);
      } catch (error) {
        if (!stopped) setPollError(errorMessage(error));
      } finally {
        if (!stopped) timer = setTimeout(poll, 2_000);
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [client, hello, supported, selectedId, refresh]);

  const valid = goal.trim() && rows.every((row) => row.task.trim() && specialists.some((agent) => agent.agentId === row.agentId))
    && new Set(rows.map((row) => row.agentId)).size === rows.length;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !supported || (!pending && !valid)) return;
    sending.current = true;
    const submission = pending ?? {
      idempotencyKey: randomUUID(),
      goal: goal.trim(),
      assignments: rows.map(({ agentId, task }) => ({ agentId, task: task.trim() })),
    };
    setPending(submission);
    setSubmitting(true);
    setActionError(undefined);
    try {
      const { run } = await client.call<{ run: TeamRun }>("team.runs.start", submission);
      setRecent((current) => [run, ...(current ?? []).filter(({ runId }) => runId !== run.runId)].slice(0, 10));
      setSelectedId(run.runId);
      setDetail(run);
      setGoal("");
      setRows([emptyAssignment(), emptyAssignment()]);
      setPending(null);
      setRefresh((value) => value + 1);
    } catch (error) {
      if (error instanceof GatewayResponseError && ["INVALID_REQUEST", "BUSY", "CONFLICT", "UNSUPPORTED"].includes(error.code)) {
        setPending(null);
        setActionError(errorMessage(error));
      } else {
        setActionError(t("Submission could not be confirmed. Retry uses the same run identity. {error}", { error: errorMessage(error) }));
      }
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  async function cancel(runId: string) {
    if (cancelling || !supported) return;
    setCancelling(true);
    setActionError(undefined);
    try {
      await client.call("team.runs.cancel", { runId });
      setRefresh((value) => value + 1);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setCancelling(false);
    }
  }

  function updateRow(rowId: string, change: Partial<Assignment>) {
    setRows((current) => current.map((row) => row.rowId === rowId ? { ...row, ...change } : row));
  }

  if (!supported) {
    return (
      <p className="p-4 text-sm text-slate-300">
        {status === "connected"
          ? t("Team runs require a standalone adapter with authenticated team runs enabled.")
          : t("Connect to a gateway to view or start team runs.")}
      </p>
    );
  }

  const result = detail?.runId === activeRunId ? detail : null;
  return (
    <div className="h-full space-y-5 overflow-y-auto p-4 text-sm text-slate-100">
      <form className="space-y-3" onSubmit={(event) => void submit(event)}>
        <h2 className="font-semibold text-cyan-100">{t("New team run")}</h2>
        {specialists.length < 2 && <p className="text-slate-300">{t("Add at least two specialist agents to start a team run.")}</p>}
        <fieldset className="space-y-3 disabled:opacity-60" disabled={Boolean(pending) || specialists.length < 2}>
          <label className="block space-y-1">
            <span>{t("Shared goal")}</span>
            <textarea className={controls} rows={2} maxLength={MAX_TEXT} value={goal} onChange={(event) => setGoal(event.target.value)} />
          </label>
          {rows.map((row, index) => (
            <fieldset key={row.rowId} className="space-y-2 rounded-md border border-white/10 p-2.5">
              <legend className="px-1 text-slate-300">{t("Assignment {number}", { number: index + 1 })}</legend>
              <label className="block space-y-1">
                <span>{t("Agent")}</span>
                <select className={controls} value={row.agentId} onChange={(event) => updateRow(row.rowId, { agentId: event.target.value })}>
                  <option value="">{t("Select a specialist")}</option>
                  {row.agentId && !specialists.some((agent) => agent.agentId === row.agentId) && <option value={row.agentId} disabled>{t("Unavailable specialist")}</option>}
                  {specialists.map((agent) => (
                    <option key={agent.agentId} value={agent.agentId} disabled={rows.some((other) => other.rowId !== row.rowId && other.agentId === agent.agentId)}>
                      {agent.name}{agent.role ? ` · ${agent.role}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span>{t("Task")}</span>
                <textarea className={controls} rows={2} maxLength={MAX_TEXT} value={row.task} onChange={(event) => updateRow(row.rowId, { task: event.target.value })} />
              </label>
              {rows.length > 2 && (
                <button className="text-xs text-slate-300 underline" type="button" onClick={() => setRows((current) => current.filter((entry) => entry.rowId !== row.rowId))}>
                  {t("Remove assignment {number}", { number: index + 1 })}
                </button>
              )}
            </fieldset>
          ))}
          {rows.length < Math.min(MAX_MEMBERS, specialists.length) && (
            <button type="button" className={button} onClick={() => setRows((current) => [...current, emptyAssignment()])}>
              {t("Add assignment")}
            </button>
          )}
        </fieldset>
        <button type="submit" className={button} disabled={submitting || (!pending && !valid)}>
          {submitting ? t("Submitting…") : pending ? t("Retry submission") : t("Start team run")}
        </button>
        {actionError && <p role="alert" className="text-rose-200">{actionError}</p>}
      </form>
      <section className="space-y-3 border-t border-cyan-400/20 pt-4" aria-label={t("Team run results")}>
        <h2 className="font-semibold text-cyan-100">{t("Recent team runs")}</h2>
        {pollError && <p role="alert" className="text-rose-200">{pollError}</p>}
        {!pollError && !recent && <p role="status" className="text-slate-300">{t("Loading team runs…")}</p>}
        {recent?.length === 0 && <p className="text-slate-300">{t("No team runs yet.")}</p>}
        {Boolean(recent?.length) && (
          <label className="block space-y-1">
            <span className="sr-only">{t("Select a team run")}</span>
            <select className={controls} value={activeRunId ?? ""} onChange={(event) => setSelectedId(event.target.value)}>
              {recent?.map((run) => (
                <option key={run.runId} value={run.runId}>
                  {run.goal.slice(0, 60)} · {t(LABELS[run.status])} · {new Date(run.createdAt).toLocaleString(formatLocale())}
                </option>
              ))}
            </select>
          </label>
        )}
        {result && (
          <div className="space-y-2">
            <p className="whitespace-pre-wrap break-words">{result.goal}</p>
            <p role="status" className="text-slate-300">{t(LABELS[result.status])} · {t("{done} of {total} completed", {
              done: result.members.filter((member) => member.status === "completed").length, total: result.members.length,
            })}</p>
            {result.status === "running" && (
              <button type="button" className={button} disabled={cancelling} onClick={() => void cancel(result.runId)}>
                {cancelling ? t("Stopping…") : t("Cancel team run")}
              </button>
            )}
            {result.members.map((member) => (
              <details key={member.runId} className="rounded-md border border-white/10 p-2.5">
                <summary className="cursor-pointer break-words">{member.agentName} · {t(LABELS[member.status])}</summary>
                <p className="mt-2 whitespace-pre-wrap break-words text-slate-300">{member.task}</p>
                {member.response && <p className="mt-2 whitespace-pre-wrap break-words">{member.response}</p>}
                {member.responseTruncated && <p className="mt-2 text-slate-300">{t("Result preview truncated.")}</p>}
                {member.error && <p className="mt-2 break-words text-rose-200">{tError(member.error)}</p>}
              </details>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
