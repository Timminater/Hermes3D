"use client";

import { t, tError } from "@/i18n";

import { type FormEvent, useEffect, useRef, useState } from "react";

import {
  getStandupHandoffHello,
  readStandupHandoffs,
  readStandupHandoffTarget,
  transferStandupAction,
  type NativeHandoffTarget,
} from "@/features/office/standup/handoffClient";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";
import {
  formatStandupActionEvidence,
  getStandupActionSources,
  MAX_STANDUP_ACTION_TITLE,
  type StandupHandoff,
} from "@/lib/office/standup/handoff";
import type { StandupMeeting } from "@/lib/office/standup/types";

const buttonClass = "rounded border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1.5 text-xs text-cyan-100 hover:border-cyan-400/50 disabled:opacity-40";
const formatSourceLabel = (label: string) => {
  const match = /^Blocker (\d+)$/.exec(label);
  return match ? t("Blocker {number}", { number: match[1] }) : t(label);
};

const fieldClass = "w-full rounded border border-white/15 bg-[#0b1118] px-2.5 py-2 text-sm text-white disabled:opacity-75";

export function StandupHandoffPanel(props: {
  meeting: StandupMeeting;
  gatewayUrl: string;
  client: GatewayClient;
  status: GatewayStatus;
  onConfirmed?: () => void;
}) {
  if (props.meeting.phase !== "complete") return null;
  if (!props.meeting.handoffGatewayKey) {
    return <p className="text-sm text-white/60">{t("Start a new stand-up to create Kanban follow-ups from a gateway-linked meeting.")}</p>;
  }
  if (props.status !== "connected" || !getStandupHandoffHello(props.client)) {
    return <p className="text-sm text-white/60">{t("Connect to a Hermes backend with native Kanban to transfer stand-up follow-ups.")}</p>;
  }
  return <StandupHandoffForm key={`${props.gatewayUrl}\n${props.meeting.id}`} {...props} />;
}

function StandupHandoffForm({
  meeting, gatewayUrl, client, onConfirmed,
}: {
  meeting: StandupMeeting;
  gatewayUrl: string;
  client: GatewayClient;
  onConfirmed?: () => void;
}) {
  const sources = getStandupActionSources(meeting);
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [data, setData] = useState<{ target: NativeHandoffTarget; handoffs: StandupHandoff[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [revision, setRevision] = useState(0);
  const source = sources.find((entry) => entry.id === sourceId);
  const saved = data?.handoffs.find((entry) => entry.sourceId === sourceId);
  const sourceTitle = saved?.title ?? title;
  const differentTarget = Boolean(saved && data &&
    (saved.board !== data.target.board || saved.backendScope !== data.target.backendScope));

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      readStandupHandoffTarget(client),
      readStandupHandoffs(gatewayUrl, meeting.id, controller.signal),
    ]).then(([target, handoffs]) => {
      if (!controller.signal.aborted) setData({ target, handoffs });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : t("Could not load the Kanban handoff."));
    });
    return () => controller.abort();
  }, [client, gatewayUrl, meeting.id, revision]);

  function refresh() {
    setData(null);
    setError(null);
    setRevision((value) => value + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !source || !sourceTitle.trim() || saved?.taskId || differentTarget || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const handoff = await transferStandupAction({
        client, gatewayUrl, meetingId: meeting.id, source, title: sourceTitle, target: data.target,
      });
      setData((current) => current && ({
        ...current,
        handoffs: [...current.handoffs.filter((entry) => entry.sourceId !== handoff.sourceId), handoff],
      }));
      onConfirmed?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : t("Could not transfer the stand-up action."));
      const handoffs = await readStandupHandoffs(gatewayUrl, meeting.id).catch(() => null);
      if (handoffs) setData((current) => current && ({ ...current, handoffs }));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="space-y-3 rounded-lg border border-white/10 bg-white/[0.03] p-3" onSubmit={(event) => void submit(event)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("Kanban follow-up")}</h3>
        <button type="button" className={buttonClass} onClick={refresh} disabled={busy || (!data && !error)}>{t("Refresh")}</button>
      </div>
      {data ? (
        <p className="text-xs text-white/65">{t("Board · {board}. New tasks enter the inbox for triage.", { board: data.target.board })}</p>
      ) : !error ? <p role="status" className="text-xs text-white/65">{t("Checking the board and saved actions…")}</p> : null}
      {error ? <p role="alert" className="break-words text-xs text-rose-200">{tError(error)}</p> : null}
      {!source ? <p className="text-xs text-white/65">{t("No work or blockers were recorded for this meeting.")}</p> : (
        <>
          <label className="grid gap-1 text-xs text-white/70">
            {t("Stand-up source")}
            <select className={fieldClass} value={sourceId} disabled={busy}
              onChange={(event) => { setSourceId(event.target.value); setTitle(""); setError(null); }}>
              {sources.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.profileName} · {formatSourceLabel(entry.label)}</option>
              ))}
            </select>
          </label>
          <p className="break-words text-xs text-white/70">{formatStandupActionEvidence(source)}</p>
          <p className="break-words text-xs text-white/70">{t("Hermes profile ·")}{" "}{source.profileId}</p>
          <label className="grid gap-1 text-xs text-white/70">
            {t("Action title")}
            <input className={fieldClass} maxLength={MAX_STANDUP_ACTION_TITLE} required
              value={sourceTitle} disabled={busy || Boolean(saved)}
              placeholder={t("Describe the follow-up to do")}
              onChange={(event) => setTitle(event.target.value)} />
          </label>
          {saved?.taskId ? (
            <p role="status" className="break-all text-xs text-emerald-200">{t("Created ·")}{" "}{saved.taskId}</p>
          ) : differentTarget ? (
            <p role="status" className="text-xs text-amber-200">{t("Retry on the original Hermes backend and board ({board}).", { board: saved?.board })}</p>
          ) : (
            <button type="submit" className={buttonClass} disabled={!data || !sourceTitle.trim() || busy}>
              {busy ? t("Transferring…") : saved ? t("Retry Kanban transfer") : t("Create Kanban task")}
            </button>
          )}
        </>
      )}
    </form>
  );
}
