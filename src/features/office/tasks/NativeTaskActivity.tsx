"use client";

import { useId, useRef, useState } from "react";

import { formatLocale, getLocale, t, tError } from "@/i18n";
import type { GatewayKanbanTaskDetail, LoadKanbanTaskDetail } from "@/lib/tasks/gateway";
import { formatTaskBoardNumber } from "./taskPresentation";

type ActivityState = { load: LoadKanbanTaskDetail } & (
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; result: GatewayKanbanTaskDetail }
);

const ACTIVITY_LABELS: Readonly<Record<string, string>> = {
  triage: "Triage", todo: "To do", scheduled: "Scheduled", ready: "Ready",
  running: "Running", blocked: "Blocked", review: "Review", done: "Done", archived: "Archived",
  claimed: "Task claimed", spawned: "Worker started", owner_admitted: "Kanban session admitted",
  worker_bound: "Worker attached to the run", heartbeat: "Heartbeat", completed: "Completed",
  timed_out: "Timed out", crashed: "Worker crashed", failed: "Failed", success: "Succeeded",
  cancelled: "Cancelled", aborted: "Aborted", created: "Created", updated: "Updated",
  comment_added: "Comment added", review_requested: "Review requested", unblocked: "Unblocked", retried: "Retried",
};

const label = (value: string) => getLocale() === "nl" && Object.hasOwn(ACTIVITY_LABELS, value)
  ? t(ACTIVITY_LABELS[value]) : value.replaceAll("_", " ");

function ActivityTime({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{new Date(value).toLocaleString(formatLocale())}</time> : null;
}

function HistoryNote({ total, shown }: { total: number; shown: number }) {
  return total > shown ? <p className="text-white/55">{t("Showing the latest {shown} of {total}.", {
    shown: formatTaskBoardNumber(shown), total: formatTaskBoardNumber(total),
  })}</p> : null;
}

function ActivityDetails({ detail }: { detail: GatewayKanbanTaskDetail }) {
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words">
        <dt className="text-white/55">{t("Board")}</dt><dd>{detail.board}</dd>
        <dt className="text-white/55">{t("Task ID")}</dt><dd>{detail.taskId}</dd>
        <dt className="text-white/55">{t("Native status")}</dt><dd className="capitalize">{label(detail.status)}</dd>
        {detail.currentRunId && <><dt className="text-white/55">{t("Current run")}</dt><dd>#{detail.currentRunId}</dd></>}
        {detail.blockKind && <><dt className="text-white/55">{t("Block type")}</dt><dd>{label(detail.blockKind)}</dd></>}
      </dl>
      {detail.summary && (
        <div>
          <h4 className="mb-1 font-semibold">{t("Latest summary")}</h4>
          <p className="whitespace-pre-wrap break-words">{detail.summary}</p>
        </div>
      )}
      {detail.result && (
        <div>
          <h4 className="mb-1 font-semibold">{t("Result")}</h4>
          <p className="whitespace-pre-wrap break-words">{detail.result}</p>
        </div>
      )}
      <div>
        <h4 className="mb-1 font-semibold">{t("Timeline")}</h4>
        {detail.events.total === 0 && <p className="text-white/55">{t("No events recorded.")}</p>}
        <HistoryNote total={detail.events.total} shown={detail.events.items.length} />
        <ul className="divide-y divide-white/10">
          {detail.events.items.map((event) => (
            <li key={event.id} className="space-y-1 py-2">
              <p className="break-words capitalize">{label(event.kind ?? t("Event type unavailable"))}</p>
              <p className="flex flex-wrap gap-x-2 text-white/55">
                <ActivityTime value={event.occurredAt} />
                {event.runId && <span>{t("Run #{id}", { id: event.runId })}</span>}
              </p>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="mb-1 font-semibold">{t("Runs")}</h4>
        {!detail.runs ? <p className="text-white/55">{t("Run history is unavailable.")}</p> : (
          <>
            {detail.runs.total === 0 && <p className="text-white/55">{t("No runs recorded.")}</p>}
            <HistoryNote total={detail.runs.total} shown={detail.runs.items.length} />
            <ul className="divide-y divide-white/10">
              {detail.runs.items.map((run) => (
                <li key={run.id} className="space-y-1 break-words py-2">
                  <p className="flex flex-wrap gap-x-2">
                    <span>{t("Run #{id}", { id: run.id })}</span>
                    {run.profile && <span>{run.profile}</span>}
                    {run.status && <span className="capitalize">{label(run.status)}</span>}
                  </p>
                  {run.outcome && <p><span className="text-white/55">{t("Outcome")}</span> {label(run.outcome)}</p>}
                  {run.startedAt && <p className="text-white/55">{t("Started")} <ActivityTime value={run.startedAt} /></p>}
                  {run.endedAt && <p className="text-white/55">{t("Ended")} <ActivityTime value={run.endedAt} /></p>}
                  {run.summary && <p className="whitespace-pre-wrap">{run.summary}</p>}
                  {run.error && <p className="whitespace-pre-wrap text-rose-200">{run.error}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div>
        <h4 className="mb-1 font-semibold">{t("Comments")}</h4>
        {detail.comments.total === 0 && <p className="text-white/55">{t("No comments recorded.")}</p>}
        <HistoryNote total={detail.comments.total} shown={detail.comments.items.length} />
        <ul className="divide-y divide-white/10">
          {detail.comments.items.map((comment) => (
            <li key={comment.id} className="space-y-1 break-words py-2">
              <p className="flex flex-wrap gap-x-2 text-white/55">
                {comment.author && <span>{comment.author}</span>}
                <ActivityTime value={comment.occurredAt} />
              </p>
              <p className="whitespace-pre-wrap">{comment.body ?? t("Comment text unavailable.")}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function NativeTaskActivity({ taskId, load }: { taskId: string; load: LoadKanbanTaskDetail }) {
  const contentId = useId();
  const latestRequest = useRef(0);
  const [state, setState] = useState<ActivityState | null>(null);
  const current = state?.load === load ? state : null;

  const showActivity = async () => {
    const request = ++latestRequest.current;
    setState({ load, phase: "loading" });
    try {
      const result = await load(taskId);
      if (request === latestRequest.current) setState({ load, phase: "ready", result });
    } catch (error) {
      const message = error instanceof Error ? error.message : t("Try loading activity again.");
      if (request === latestRequest.current) setState({ load, phase: "error", message });
    }
  };

  return (
    <section aria-label={t("Native task activity")} className="space-y-3 rounded border border-emerald-500/20 bg-black/20 p-3 text-xs text-white/85">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          className="ui-btn-secondary px-2 py-1"
          type="button"
          aria-expanded={current !== null}
          aria-controls={contentId}
          onClick={() => {
            if (current) {
              latestRequest.current += 1;
              setState(null);
            } else {
              void showActivity();
            }
          }}
        >
          {current ? t("Hide native activity") : t("Show native activity")}
        </button>
        {current && current.phase !== "loading" && (
          <button type="button" className="ui-btn-secondary px-2 py-1" onClick={() => void showActivity()}>
            {current.phase === "error" ? t("Retry activity") : t("Reload activity")}
          </button>
        )}
      </div>
      <div id={contentId} hidden={!current} aria-busy={current?.phase === "loading"}>
        {current?.phase === "loading" && <p role="status">{t("Loading native task activity…")}</p>}
        {current?.phase === "error" && <p role="alert" className="break-words text-rose-200">{t("Unable to load native task activity. {message}", { message: tError(current.message) })}</p>}
        {current?.phase === "ready" && <ActivityDetails detail={current.result} />}
      </div>
    </section>
  );
}
