"use client";

import { useId, useRef, useState } from "react";

import type { GatewayKanbanTaskDetail, LoadKanbanTaskDetail } from "@/lib/tasks/gateway";

type ActivityState = { load: LoadKanbanTaskDetail } & (
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; result: GatewayKanbanTaskDetail }
);

const label = (value: string) => value.replaceAll("_", " ");

function ActivityTime({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{new Date(value).toLocaleString()}</time> : null;
}

function HistoryNote({ total, shown }: { total: number; shown: number }) {
  return total > shown ? <p className="text-white/55">Showing the latest {shown} of {total}.</p> : null;
}

function ActivityDetails({ detail }: { detail: GatewayKanbanTaskDetail }) {
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words">
        <dt className="text-white/55">Board</dt><dd>{detail.board}</dd>
        <dt className="text-white/55">Task ID</dt><dd>{detail.taskId}</dd>
        <dt className="text-white/55">Native status</dt><dd className="capitalize">{label(detail.status)}</dd>
        {detail.currentRunId && <><dt className="text-white/55">Current run</dt><dd>#{detail.currentRunId}</dd></>}
        {detail.blockKind && <><dt className="text-white/55">Block type</dt><dd>{label(detail.blockKind)}</dd></>}
      </dl>
      {detail.summary && (
        <div>
          <h4 className="mb-1 font-semibold">Latest summary</h4>
          <p className="whitespace-pre-wrap break-words">{detail.summary}</p>
        </div>
      )}
      {detail.result && (
        <div>
          <h4 className="mb-1 font-semibold">Result</h4>
          <p className="whitespace-pre-wrap break-words">{detail.result}</p>
        </div>
      )}
      <div>
        <h4 className="mb-1 font-semibold">Timeline</h4>
        {detail.events.total === 0 && <p className="text-white/55">No events recorded.</p>}
        <HistoryNote total={detail.events.total} shown={detail.events.items.length} />
        <ul className="divide-y divide-white/10">
          {detail.events.items.map((event) => (
            <li key={event.id} className="space-y-1 py-2">
              <p className="break-words capitalize">{label(event.kind ?? "Event type unavailable")}</p>
              <p className="flex flex-wrap gap-x-2 text-white/55">
                <ActivityTime value={event.occurredAt} />
                {event.runId && <span>Run #{event.runId}</span>}
              </p>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="mb-1 font-semibold">Runs</h4>
        {!detail.runs ? <p className="text-white/55">Run history is unavailable.</p> : (
          <>
            {detail.runs.total === 0 && <p className="text-white/55">No runs recorded.</p>}
            <HistoryNote total={detail.runs.total} shown={detail.runs.items.length} />
            <ul className="divide-y divide-white/10">
              {detail.runs.items.map((run) => (
                <li key={run.id} className="space-y-1 break-words py-2">
                  <p className="flex flex-wrap gap-x-2">
                    <span>Run #{run.id}</span>
                    {run.profile && <span>{run.profile}</span>}
                    {run.status && <span className="capitalize">{label(run.status)}</span>}
                  </p>
                  {run.outcome && <p><span className="text-white/55">Outcome</span> {label(run.outcome)}</p>}
                  {run.startedAt && <p className="text-white/55">Started <ActivityTime value={run.startedAt} /></p>}
                  {run.endedAt && <p className="text-white/55">Ended <ActivityTime value={run.endedAt} /></p>}
                  {run.summary && <p className="whitespace-pre-wrap">{run.summary}</p>}
                  {run.error && <p className="whitespace-pre-wrap text-rose-200">{run.error}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div>
        <h4 className="mb-1 font-semibold">Comments</h4>
        {detail.comments.total === 0 && <p className="text-white/55">No comments recorded.</p>}
        <HistoryNote total={detail.comments.total} shown={detail.comments.items.length} />
        <ul className="divide-y divide-white/10">
          {detail.comments.items.map((comment) => (
            <li key={comment.id} className="space-y-1 break-words py-2">
              <p className="flex flex-wrap gap-x-2 text-white/55">
                {comment.author && <span>{comment.author}</span>}
                <ActivityTime value={comment.occurredAt} />
              </p>
              <p className="whitespace-pre-wrap">{comment.body ?? "Comment text unavailable."}</p>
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
      const message = error instanceof Error ? error.message : "Try loading activity again.";
      if (request === latestRequest.current) setState({ load, phase: "error", message });
    }
  };

  return (
    <section aria-label="Native task activity" className="space-y-3 rounded border border-emerald-500/20 bg-black/20 p-3 text-xs text-white/85">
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
          {current ? "Hide native activity" : "Show native activity"}
        </button>
        {current && current.phase !== "loading" && (
          <button type="button" className="ui-btn-secondary px-2 py-1" onClick={() => void showActivity()}>
            {current.phase === "error" ? "Retry activity" : "Reload activity"}
          </button>
        )}
      </div>
      <div id={contentId} hidden={!current} aria-busy={current?.phase === "loading"}>
        {current?.phase === "loading" && <p role="status">Loading native task activity…</p>}
        {current?.phase === "error" && <p role="alert" className="break-words text-rose-200">Unable to load native task activity. {current.message}</p>}
        {current?.phase === "ready" && <ActivityDetails detail={current.result} />}
      </div>
    </section>
  );
}
