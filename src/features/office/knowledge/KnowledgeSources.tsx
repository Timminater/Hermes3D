import { ExternalLink } from "lucide-react";

import { t } from "@/i18n";
import type { KnowledgeSource } from "@/lib/office/knowledge";

import { knowledgeWebUrl } from "./knowledgeClient";

export const knowledgeButton = "rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-slate-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-50";
export const knowledgePrimaryButton = `${knowledgeButton} border-cyan-400/40 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/25`;
export const knowledgeInput = "min-w-0 w-full rounded-md border border-white/15 bg-[#0b1119] px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-50";

export function sourceText(source: KnowledgeSource) {
  return source.reference ? `${source.label} · ${source.reference}` : source.label;
}

export function KnowledgeSources({ sources }: { sources: KnowledgeSource[] }) {
  return (
    <dl className="space-y-1 text-xs text-slate-300">
      <dt className="font-medium text-slate-400">{t("Sources")}</dt>
      {sources.length === 0 ? <dd>{t("Manual note")}</dd> : sources.map((source, index) => {
        const href = source.kind === "url" ? knowledgeWebUrl(source.reference) : null;
        return (
          <dd key={index} className="break-words [overflow-wrap:anywhere]">
            {href ? (
              <a className="inline-flex items-baseline gap-1 text-cyan-200 underline decoration-cyan-400/50 hover:text-cyan-50"
                href={href} target="_blank" rel="noopener noreferrer">
                <span>{source.label}</span><ExternalLink size={11} className="shrink-0" aria-hidden="true" />
              </a>
            ) : sourceText(source)}
          </dd>
        );
      })}
    </dl>
  );
}
