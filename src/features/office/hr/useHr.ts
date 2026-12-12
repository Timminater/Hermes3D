"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "@/i18n";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";
import { GatewayResponseError } from "@/lib/gateway/errors";
import { randomUUID } from "@/lib/uuid";
import { isHrSnapshot, type HrAction, type HrSnapshot } from "./hrTypes";

type HrClient = Pick<GatewayClient, "call" | "getLastHello" | "getConnectedGatewayUrl"> & Partial<Pick<GatewayClient, "onEvent">>;
type UseHrParams = { client: HrClient; status: GatewayStatus; gatewayUrl: string | null | undefined };
type HrConnection = { client: HrClient; url: string; backendScope: string };
type Submission = HrConnection & { action: HrAction; body: string; revision: number; idempotencyKey: string };

export type HrController = {
  enabled: boolean;
  scope: object | null;
  scopeKey: string;
  snapshot: HrSnapshot | null;
  error: string | null;
  busy: boolean;
  unconfirmedAction: HrAction | null;
  isCurrent: () => boolean;
  refresh: () => Promise<void>;
  act: (action: HrAction, revision?: number) => Promise<HrSnapshot>;
};

function activeHello(client: HrClient, url: string) {
  const hello = client.getLastHello?.();
  const methods = hello?.features?.methods;
  return url && client.getConnectedGatewayUrl?.()?.trim() === url && hello?.adapterType === "hermes"
    && typeof hello.hrConnectionScope === "string" && hello.hrConnectionScope.trim()
    && Array.isArray(methods) && methods.includes("hr.status") && methods.includes("hr.action") ? hello : null;
}

function parseSnapshot(value: unknown): HrSnapshot {
  if (!isHrSnapshot(value)) throw new Error(t("The gateway returned an invalid HR snapshot."));
  return value;
}

function submissionFor(connection: HrConnection, submission: Submission | null) {
  return submission?.client === connection.client && submission.url === connection.url
    && submission.backendScope === connection.backendScope ? submission : null;
}

export function useHr({ client, status, gatewayUrl }: UseHrParams): HrController {
  const url = gatewayUrl?.trim() ?? "";
  const hello = status === "connected" ? activeHello(client, url) : null;
  const scope = useMemo(() => hello?.hrConnectionScope ? {
    key: randomUUID(),
    client,
    url,
    backendScope: hello.hrConnectionScope,
    snapshot: null as HrSnapshot | null,
    generation: 0,
    busy: false,
    poll: null as Promise<void> | null,
  } : null, [client, hello, url]);
  const mountedScope = useRef<typeof scope>(null);
  const [record, setRecord] = useState<{ scope: object; snapshot: HrSnapshot | null; error: string | null } | null>(null);
  const outstanding = useRef<Submission | null>(null);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [busyScope, setBusyScope] = useState<object | null>(null);

  useLayoutEffect(() => {
    mountedScope.current = scope;
    return () => { mountedScope.current = null; };
  }, [scope]);

  const isCurrent = useCallback(() => Boolean(scope && scope === mountedScope.current && activeHello(scope.client, scope.url) === hello),
    [hello, scope]);

  const refresh = useCallback(async () => {
    if (!scope || !isCurrent()) return;
    if (scope.poll) return scope.poll;
    const generation = scope.generation;
    const poll = (async () => {
      try {
        const snapshot = parseSnapshot(await client.call("hr.status", {}));
        if (!isCurrent() || generation !== scope.generation) return;
        if (scope.snapshot && snapshot.revision < scope.snapshot.revision) return;
        scope.snapshot = snapshot;
        setRecord({ scope, snapshot, error: null });
      } catch (reason) {
        if (isCurrent() && generation === scope.generation) {
          const error = reason instanceof Error ? reason.message : t("Studio could not load HR.");
          setRecord({ scope, snapshot: scope.snapshot, error });
        }
      }
    })();
    scope.poll = poll;
    try {
      await poll;
    } finally {
      if (scope.poll === poll) scope.poll = null;
    }
  }, [client, isCurrent, scope]);

  useEffect(() => {
    if (!scope) return;
    void refresh();
    const unsubscribe = client.onEvent?.((event) => { if (event.event === "hr.changed") void refresh(); });
    const interval = setInterval(() => { void refresh(); }, 4_000);
    return () => { unsubscribe?.(); clearInterval(interval); };
  }, [client, refresh, scope]);

  const act = useCallback(async (action: HrAction, revision?: number) => {
    if (!scope || !isCurrent() || !scope.snapshot) throw new Error(t("Reconnect to load this HR office before making changes."));
    if (scope.busy) throw new Error(t("Wait for the current HR action to finish."));
    const body = JSON.stringify(action);
    const retry = submissionFor(scope, outstanding.current);
    if (retry && retry.body !== body) throw new Error(t("Confirm the previous HR action before submitting another change."));
    const requestedRevision = revision ?? scope.snapshot.revision;
    if (!retry && requestedRevision !== scope.snapshot.revision) throw new Error(t("HR changed. Review the latest records before confirming your action."));
    const pending = retry ?? { action, body, revision: requestedRevision, idempotencyKey: randomUUID(), client: scope.client,
      url: scope.url, backendScope: scope.backendScope };
    outstanding.current = pending;
    setSubmission(pending);
    scope.busy = true;
    scope.generation++;
    scope.poll = null;
    setBusyScope(scope);
    const settle = () => {
      if (outstanding.current === pending) {
        outstanding.current = null;
        setSubmission(null);
      }
    };
    try {
      const snapshot = parseSnapshot(await client.call("hr.action", {
        ...pending.action,
        connectionScope: scope.backendScope,
        revision: pending.revision,
        idempotencyKey: pending.idempotencyKey,
      }));
      if (!isCurrent()) throw new Error(t("The HR connection changed during the action."));
      settle();
      if (snapshot.revision >= scope.snapshot.revision) {
        scope.snapshot = snapshot;
        setRecord({ scope, snapshot, error: null });
      }
      return snapshot;
    } catch (error) {
      if (!isCurrent()) throw error;
      if (error instanceof GatewayResponseError) {
        settle();
        throw error;
      }
      throw new Error(t("The gateway did not confirm the action. Retry to check the same submission."));
    } finally {
      scope.busy = false;
      setBusyScope((current) => current === scope ? null : current);
      if (isCurrent()) {
        void refresh();
      }
    }
  }, [client, isCurrent, refresh, scope]);

  const busy = scope !== null && busyScope === scope;
  return {
    enabled: scope !== null,
    scope,
    scopeKey: scope?.key ?? "",
    snapshot: record?.scope === scope ? record.snapshot : null,
    error: record?.scope === scope ? record.error : null,
    busy,
    unconfirmedAction: !busy && scope ? submissionFor(scope, submission)?.action ?? null : null,
    isCurrent,
    refresh,
    act,
  };
}
