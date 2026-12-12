"use client";

import { getLocale, t } from "@/i18n";

import type { ReactNode } from "react";

const OPERATIONS = ["decisions", "health", "projects", "knowledge", "organization", "hr", "team", "stations"] as const;
type Operation = typeof OPERATIONS[number];
type OperationPanel = { label: string; count?: number; content: ReactNode };
type StandardTab =
  | "inbox"
  | "history"
  | "kanban"
  | "playbooks"
  | "analytics";

export type HQSidebarTab = StandardTab | Operation;
type HQSidebarProps = {
  operationsPanels?: Partial<Record<Operation, OperationPanel>>;
  open: boolean;
  activeTab: HQSidebarTab;
  inboxCount: number;
  onToggle: () => void;
  onTabChange: (tab: HQSidebarTab) => void;
  onOpenMarketplace: () => void;
  onAddAgent?: () => void;
  onOpenCompanyBuilder?: () => void;
  inboxPanel: ReactNode;
  historyPanel: ReactNode;
  kanbanPanel: ReactNode;
  playbooksPanel: ReactNode;
  analyticsPanel: ReactNode;
};

const TAB_LABELS: Record<StandardTab, string> = {
  inbox: "Inbox",
  history: "History",
  kanban: "Kanban",
  playbooks: "Playbooks",
  analytics: "Analytics",
};

const formatCount = (value: number) => getLocale() === "nl" ? value.toLocaleString("nl-NL") : String(value);

const PRIMARY_TABS: StandardTab[] = ["inbox", "history", "kanban", "playbooks"];

export function HQSidebar({
  open,
  activeTab,
  inboxCount,
  operationsPanels = {},
  onToggle,
  onTabChange,
  onOpenMarketplace,
  onAddAgent,
  onOpenCompanyBuilder,
  inboxPanel,
  historyPanel,
  kanbanPanel,
  playbooksPanel,
  analyticsPanel,
}: HQSidebarProps) {
  const panels: Partial<Record<HQSidebarTab, OperationPanel>> = {
    inbox: { label: t(TAB_LABELS.inbox), content: inboxPanel, count: inboxCount },
    history: { label: t(TAB_LABELS.history), content: historyPanel },
    kanban: { label: t(TAB_LABELS.kanban), content: kanbanPanel },
    playbooks: { label: t(TAB_LABELS.playbooks), content: playbooksPanel },
    analytics: { label: t(TAB_LABELS.analytics), content: analyticsPanel },
    ...operationsPanels,
  };
  // A backend change can withdraw a panel while HQ is open.
  const currentTab = panels[activeTab] ? activeTab : "inbox";
  const analyticsOnly = currentTab === "analytics";
  const railOnly = analyticsOnly;
  const tabs = [...PRIMARY_TABS, ...OPERATIONS.filter((key) => operationsPanels[key])];
  const waiting = operationsPanels.decisions?.count ?? 0;
  const panelWidth = currentTab === "kanban" ? "w-[min(calc(100vw-2.25rem),1180px)]"
    : currentTab === "hr" || currentTab === "knowledge" ? "w-[min(calc(100vw-2.25rem),680px)]" : "w-[min(calc(100vw-2.25rem),400px)]";

  return (
    <aside className="dark [color-scheme:dark] pointer-events-none fixed inset-y-0 right-0 z-20 flex justify-end">
      <div className="pointer-events-auto mb-14 mt-36 flex w-9 shrink-0 flex-col items-end gap-1.5 overflow-y-auto overscroll-contain [scrollbar-width:none] min-[420px]:mt-28 sm:mt-14 [&>button]:shrink-0">
        <button
          type="button"
          onClick={onToggle}
          className="rounded-l-md border border-r-0 border-cyan-500/30 bg-[#06090d]/90 px-1.5 py-2.5 font-mono text-[10px] font-semibold tracking-[0.2em] text-cyan-300 shadow-xl backdrop-blur transition-colors hover:border-cyan-400/50 hover:text-cyan-100"
          aria-expanded={open}
          aria-label={open ? t("Collapse headquarters sidebar") : t("Open headquarters sidebar")}
        >
          <span className="block leading-none [writing-mode:vertical-rl]">
            {open ? t("COLLAPSE HQ") : t("OPEN HQ")}
          </span>
        </button>

        {waiting > 0 && (
          <button
            type="button"
            aria-label={t("Review pending decisions ({count})", { count: formatCount(waiting) })}
            className="w-full shrink-0 rounded-l-md bg-amber-300 py-2 text-sm font-bold text-black"
            onClick={() => {
              onTabChange("decisions");
              if (!open) onToggle();
            }}
          >
            {formatCount(waiting)}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onOpenMarketplace();
          }}
          className="rounded-l-md border border-r-0 border-fuchsia-500/25 bg-[#100611]/90 px-1.5 py-2.5 font-mono text-[10px] font-semibold tracking-[0.2em] text-fuchsia-300/80 shadow-xl backdrop-blur transition-colors hover:border-fuchsia-400/45 hover:text-fuchsia-100"
          aria-label={t("Open marketplace")}
        >
          <span className="block leading-none [writing-mode:vertical-rl]">
            {t("MARKETPLACE")}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onTabChange("analytics");
            if (!open) {
              onToggle();
            }
          }}
          className={`rounded-l-md border border-r-0 px-1.5 py-2.5 font-mono text-[10px] font-semibold tracking-[0.2em] shadow-xl backdrop-blur transition-colors ${
            analyticsOnly
              ? "border-amber-400/50 bg-[#1a1206]/95 text-amber-200"
              : "border-amber-500/25 bg-[#120d06]/90 text-amber-300/80 hover:border-amber-400/45 hover:text-amber-100"
          }`}
          aria-pressed={analyticsOnly}
          aria-label={t("Open analytics sidebar")}
        >
          <span className="block leading-none [writing-mode:vertical-rl]">
            {t("ANALYTICS")}
          </span>
        </button>
      </div>

      {open ? (
        <div
          className={`pointer-events-auto flex h-full flex-col border-l border-cyan-500/20 bg-black/85 shadow-2xl backdrop-blur ${panelWidth}`}
        >
          <div className="flex flex-wrap items-center gap-x-2 border-b border-cyan-500/15 px-4 py-2 [@media(max-height:520px)]:py-1">
            <div className="font-mono text-[10px] font-semibold tracking-[0.32em] text-cyan-300/80">
              {analyticsOnly ? t("ANALYTICS") : t("HEADQUARTERS")}
            </div>
            <div className="mt-1 w-full font-mono text-[11px] text-white/65 [@media(max-height:520px)]:hidden">
              {analyticsOnly
                ? t("Cost, budgets, and performance intelligence.")
                : t("Review requests, manage projects and follow agent activity.")}
            </div>
            {!railOnly && onAddAgent ? (
              <button
                type="button"
                onClick={onAddAgent}
                className="mt-2 rounded border border-cyan-500/20 bg-cyan-500/10 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-200 transition-colors hover:border-cyan-400/40 hover:text-cyan-100"
              >
                {t("Add Agent")}
              </button>
            ) : null}
            {!railOnly && onOpenCompanyBuilder ? (
              <button
                type="button"
                onClick={onOpenCompanyBuilder}
                className="mt-2 rounded border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-emerald-200 transition-colors hover:border-emerald-400/40 hover:text-emerald-100"
              >
                {t("Build Company")}
              </button>
            ) : null}
            {railOnly ? (
              <button
                type="button"
                onClick={() => onTabChange("inbox")}
                className="mt-2 rounded border border-cyan-500/20 bg-cyan-500/10 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-200 transition-colors hover:border-cyan-400/40 hover:text-cyan-100"
              >
                {t("Back To HQ")}
              </button>
            ) : null}
          </div>

          {!railOnly ? (
            <div
              role="tablist"
              aria-label={t("Headquarters panels")}
              className="flex max-h-[34dvh] flex-wrap overflow-y-auto border-b border-cyan-500/15"
              onKeyDown={(event) => {
                const index = tabs.indexOf(currentTab);
                const next = {
                  ArrowRight: (index + 1) % tabs.length,
                  ArrowLeft: (index - 1 + tabs.length) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                }[event.key];
                if (typeof next !== "number") return;
                event.preventDefault();
                onTabChange(tabs[next]);
                event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
              }}
            >
              {tabs.map((tab, index) => {
                const item = panels[tab]!;
                const selected = tab === currentTab;
                const count = item.count ?? 0;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    aria-controls={`hq-panel-${tab}`}
                    id={`hq-tab-${tab}`}
                    onClick={() => onTabChange(tab)}
                    className={`flex min-w-0 grow items-center justify-center gap-1 border-b-2 px-1 py-2 font-mono text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-200 ${
                      index < PRIMARY_TABS.length ? "basis-1/4 uppercase" : "basis-1/3"
                    } ${selected
                      ? "border-cyan-300 bg-cyan-500/10 text-cyan-100"
                      : "border-transparent text-white/70 hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    <span>{item.label}</span>
                    {count > 0 && (
                      <span className="rounded bg-cyan-500/15 px-1 py-0.5 text-[10px] text-cyan-200" aria-label={tab === "inbox" ? t("{count} unread", { count: formatCount(count) }) : t("{count} pending", { count: formatCount(count) })}>
                        {formatCount(count)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div
            role="tabpanel"
            key={currentTab}
            id={`hq-panel-${currentTab}`}
            aria-labelledby={analyticsOnly ? undefined : `hq-tab-${currentTab}`}
            aria-label={analyticsOnly ? t(TAB_LABELS.analytics) : undefined}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {panels[currentTab]?.content}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
