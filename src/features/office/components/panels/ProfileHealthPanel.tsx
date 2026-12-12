"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentState } from "@/features/agents/state/store";
import {
  createProfileHealthBaseline,
  hashProfileHealthText,
  parseProfileHealthBaseline,
  profileFileStatus,
  scanProfileFiles,
  type ProfileFileScan,
  type ProfileFileStatus,
  type ProfileHealthBaseline,
} from "@/features/office/profileHealth";
import { AGENT_FILE_NAMES } from "@/lib/agents/agentFiles";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";

const STATUS_LABELS: Record<ProfileFileStatus, string> = {
  matches: "Matches baseline",
  missing: "Missing",
  changed: "Changed",
  unexpected: "Unexpected",
  untracked: "Untracked",
  inaccessible: "Inaccessible",
};

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

type ScanReport = {
  files: ProfileFileScan;
  checkedAt: number;
  storageKey: string;
  storedBaseline: string | null;
  baseline: ProfileHealthBaseline | null;
  baselineReadable: boolean;
  connection: ReturnType<GatewayClient["getLastHello"]>;
};

function ProfileHealthDetails({
  client,
  profileId,
  scope,
}: {
  client: GatewayClient;
  profileId: string;
  scope: string;
}) {
  const active = useRef(false);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [scanning, setScanning] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function scan() {
    const connection = client.getLastHello();
    setScanning(true);
    setReviewing(false);
    setMessage(null);
    setProblem(null);
    setReport(null);
    try {
      const files = await scanProfileFiles(client, profileId);
      const storageKey = "hermes3d.profile-health.v1." + await hashProfileHealthText(scope);
      if (!active.current) return;
      if (client.getLastHello() !== connection) throw new Error("The gateway connection changed during the scan.");

      let storedBaseline: string | null = null;
      let baseline: ProfileHealthBaseline | null = null;
      let baselineReadable = true;
      try {
        storedBaseline = window.localStorage.getItem(storageKey);
      } catch {
        baselineReadable = false;
        setProblem("The saved baseline could not be read in this browser.");
      }
      if (baselineReadable) {
        try {
          baseline = parseProfileHealthBaseline(storedBaseline);
        } catch {
          setProblem("The saved baseline is invalid. An approved replacement can repair it.");
        }
      }
      setReport({ files, checkedAt: Date.now(), storageKey, storedBaseline, baseline, baselineReadable, connection });
    } catch (error) {
      if (active.current) setProblem(error instanceof Error ? error.message : "The profile scan failed.");
    } finally {
      if (active.current) setScanning(false);
    }
  }

  function approveBaseline() {
    if (!report || !reviewing || !report.baselineReadable) return;
    if (client.getLastHello() !== report.connection) {
      setProblem("The gateway connection changed. Scan this profile again.");
      setReviewing(false);
      return;
    }
    const baseline = createProfileHealthBaseline(report.files, Date.now());
    if (!baseline) return;
    try {
      if (window.localStorage.getItem(report.storageKey) !== report.storedBaseline) {
        setProblem("The baseline changed in another tab. Scan this profile again.");
        setReviewing(false);
        return;
      }
      const storedBaseline = JSON.stringify(baseline);
      window.localStorage.setItem(report.storageKey, storedBaseline);
      setReport({ ...report, baseline, storedBaseline });
      setProblem(null);
      setMessage("Baseline saved in this browser.");
      setReviewing(false);
    } catch {
      setProblem("The baseline could not be saved in this browser.");
    }
  }

  const complete = report && AGENT_FILE_NAMES.every((name) => report.files[name].kind !== "inaccessible");
  const isReplacement = report?.storedBaseline != null;
  return (
    <div className="grid gap-3">
      <button type="button" className="ui-btn-secondary justify-self-start rounded-md px-3 py-1.5 text-xs" disabled={scanning} onClick={() => void scan()}>
        {scanning ? "Scanning…" : report ? "Scan again" : "Scan profile"}
      </button>
      {report ? (
        <>
          <div className="text-xs text-muted-foreground">
            <p>Scanned {DATE_FORMAT.format(report.checkedAt)}</p>
            <p>{report.baseline
              ? `Baseline approved ${DATE_FORMAT.format(report.baseline.approvedAt)}`
              : report.baselineReadable && !isReplacement ? "No approved baseline" : "Baseline unavailable"}</p>
          </div>
          <table className="w-full border-separate border-spacing-0 text-left text-xs">
            <thead className="text-muted-foreground">
              <tr><th scope="col" className="px-2 py-1.5 font-medium">File</th><th scope="col" className="px-2 py-1.5 font-medium">Status</th></tr>
            </thead>
            <tbody>
              {AGENT_FILE_NAMES.map((name) => {
                const expected = report.baseline?.hashes[name];
                const status = profileFileStatus(report.files[name], expected);
                return (
                  <tr key={name}>
                    <th scope="row" className="border-t border-border px-2 py-1.5 font-mono font-normal">{name}</th>
                    <td className="border-t border-border px-2 py-1.5">
                      {expected === null && status === "missing" ? "Missing · approved absence" : STATUS_LABELS[status]}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!complete ? (
            <p className="text-xs text-muted-foreground">A baseline requires a complete scan.</p>
          ) : report.baselineReadable && (reviewing ? (
            <div className="grid gap-2 rounded-md border border-border p-3 text-xs">
              <p>{isReplacement
                ? "Replace the approved baseline with the file hashes and absences from this scan?"
                : "Approve the file hashes and absences from this scan as the baseline?"}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="ui-btn-primary rounded-md px-2.5 py-1.5" onClick={approveBaseline}>
                  {isReplacement ? "Approve replacement" : "Approve baseline"}
                </button>
                <button type="button" className="ui-btn-secondary rounded-md px-2.5 py-1.5" onClick={() => setReviewing(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="ui-btn-secondary justify-self-start rounded-md px-3 py-1.5 text-xs" onClick={() => setReviewing(true)}>
              {isReplacement ? "Review baseline replacement" : "Review baseline"}
            </button>
          ))}
        </>
      ) : null}
      {message ? <p role="status" className="text-xs text-muted-foreground">{message}</p> : null}
      {problem ? <p role="alert" className="ui-alert-danger rounded-md p-2 text-xs">{problem}</p> : null}
    </div>
  );
}

export function ProfileHealthPanel({
  client,
  status,
  gatewayUrl,
  gatewayFileReads,
  agents,
}: {
  client: GatewayClient;
  status: GatewayStatus;
  gatewayUrl: string;
  gatewayFileReads: boolean;
  agents: readonly Pick<AgentState, "agentId" | "name">[];
}) {
  const [selectedId, setSelectedId] = useState("");
  const profileId = agents.some(({ agentId }) => agentId === selectedId) ? selectedId : agents[0]?.agentId;
  const hello = client.getLastHello();
  const scope = JSON.stringify([gatewayUrl.trim(), hello?.adapterType, hello?.nativeOperationScope, profileId]);

  return (
    <section className="grid gap-3 p-4 text-foreground" aria-labelledby="profile-health-heading">
      <h2 id="profile-health-heading" className="text-sm font-semibold">Profile file health</h2>
      {status !== "connected" ? (
        <p className="text-xs text-muted-foreground">Connect to the gateway to scan profile files.</p>
      ) : !gatewayFileReads ? (
        <p className="text-xs text-muted-foreground">Profile file reads are unavailable on this connection.</p>
      ) : !globalThis.crypto?.subtle ? (
        <p className="text-xs text-muted-foreground">Open Studio on HTTPS or localhost to use browser hashing.</p>
      ) : !profileId ? (
        <p className="text-xs text-muted-foreground">No profiles loaded.</p>
      ) : (
        <>
          <label className="grid gap-1 text-xs">
            Profile
            <select className="rounded-md border border-border bg-surface-2 p-2" value={profileId} onChange={(event) => setSelectedId(event.target.value)}>
              {agents.map(({ agentId, name }) => <option key={agentId} value={agentId}>{name && name !== agentId ? `${name} (${agentId})` : agentId}</option>)}
            </select>
          </label>
          <ProfileHealthDetails key={scope} client={client} profileId={profileId} scope={scope} />
        </>
      )}
    </section>
  );
}
