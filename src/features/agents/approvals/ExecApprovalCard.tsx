import { formatLocale, t, tError } from "@/i18n";
import { memo } from "react";
import type { ExecApprovalDecision, PendingExecApproval } from "./types";

const formatApprovalExpiry = (timestampMs: number): string => {
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime()) || timestampMs <= 0) return t("Unknown");
  return new Intl.DateTimeFormat(formatLocale(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

export const ExecApprovalCard = memo(function ExecApprovalCard({
  approval,
  onResolve,
  context,
  className = "",
}: {
  approval: PendingExecApproval;
  onResolve?: (id: string, decision: ExecApprovalDecision) => void;
  context?: { agent: string; session: string | null };
  className?: string;
}) {
  const disabled = approval.resolving || !onResolve;
  return (
    <div
      className={`w-full ${className} ui-badge-approval self-start rounded-md px-3 py-2 shadow-2xs`}
      data-testid={`exec-approval-card-${approval.id}`}
    >
      <div className="type-meta">
        {t("Exec approval required")}
      </div>
      {context ? (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <dt>{t("Agent")}</dt>
          <dd className="min-w-0 wrap-anywhere text-foreground">{context.agent}</dd>
          <dt>{t("Session")}</dt>
          <dd className="min-w-0 wrap-anywhere text-foreground">{context.session ?? t("Unavailable")}</dd>
        </dl>
      ) : null}
      <div className="mt-2 rounded-md bg-surface-3 px-2 py-1.5 shadow-2xs">
        <div className="font-mono text-[10px] font-semibold wrap-anywhere whitespace-pre-wrap text-foreground">{approval.command}</div>
      </div>
      <div className="mt-2 grid gap-1 text-[11px] text-muted-foreground sm:grid-cols-2">
        <div>{t("Host: ")}{approval.host ?? t("unknown")}</div>
        <div>{t("Expires: ")}{formatApprovalExpiry(approval.expiresAtMs)}</div>
        {approval.cwd ? <div className="wrap-anywhere sm:col-span-2">{t("CWD: ")}{approval.cwd}</div> : null}
      </div>
      {approval.error ? (
        <div role="alert" className="ui-alert-danger mt-2 rounded-md px-2 py-1 text-[11px] wrap-anywhere shadow-2xs">
          {tError(approval.error)}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-md border border-border/70 bg-surface-3 px-2.5 py-1 font-mono text-[12px] font-medium tracking-[0.02em] text-foreground transition hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => onResolve?.(approval.id, "allow-once")}
          hidden={approval.decisions !== undefined && !approval.decisions.includes("allow-once")}
          disabled={disabled}
          aria-label={t("Allow once for exec approval {id}", { id: approval.id })}
        >
          {t("Allow once")}
        </button>
        <button
          type="button"
          className="rounded-md border border-border/70 bg-surface-3 px-2.5 py-1 font-mono text-[12px] font-medium tracking-[0.02em] text-foreground transition hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => onResolve?.(approval.id, "allow-always")}
          hidden={approval.decisions !== undefined && !approval.decisions.includes("allow-always")}
          disabled={disabled}
          aria-label={t("Always allow for exec approval {id}", { id: approval.id })}
        >
          {t("Always allow")}
        </button>
        <button
          type="button"
          className="ui-btn-danger rounded-md px-2.5 py-1 font-mono text-[12px] font-medium tracking-[0.02em] transition disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => onResolve?.(approval.id, "deny")}
          hidden={approval.decisions !== undefined && !approval.decisions.includes("deny")}
          disabled={disabled}
          aria-label={t("Deny exec approval {id}", { id: approval.id })}
        >
          {t("Deny")}
        </button>
      </div>
    </div>
  );
});
