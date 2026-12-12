"use client";

import { type FormEvent, useEffect, useState } from "react";
import { ArrowLeft, Copy, Plus, Search } from "lucide-react";

import { formatLocale, t } from "@/i18n";
import { KNOWLEDGE_LIMITS, type KnowledgeEntry, type KnowledgeSearchResult } from "@/lib/office/knowledge";

import { KnowledgeEditor } from "./KnowledgeEditor";
import { KnowledgeSources, knowledgeButton, knowledgeInput, knowledgePrimaryButton, sourceText } from "./KnowledgeSources";
import { knowledgeErrorMessage, readKnowledge, searchKnowledge } from "./knowledgeClient";

type View =
  | { kind: "library" }
  | { kind: "editor" }
  | { kind: "entry"; id: string; saved?: KnowledgeEntry };

type SearchRequest = { query: string };
type SearchResponse = { request: SearchRequest } & ({ results: KnowledgeSearchResult[] } | { error: string });

export function KnowledgePanel({ gatewayUrl }: { gatewayUrl: string }) {
  return gatewayUrl.trim()
    ? <GatewayKnowledgePanel key={gatewayUrl} gatewayUrl={gatewayUrl} />
    : <p className="p-4 text-sm text-slate-300">{t("Select a gateway to view its knowledge library.")}</p>;
}

function GatewayKnowledgePanel({ gatewayUrl }: { gatewayUrl: string }) {
  const [view, setView] = useState<View>({ kind: "library" });
  const [searchValue, setSearchValue] = useState("");
  const [searchRequest, setSearchRequest] = useState<SearchRequest>({ query: "" });
  const [response, setResponse] = useState<SearchResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void searchKnowledge(gatewayUrl, searchRequest.query, controller.signal).then(
      (results) => {
        if (!controller.signal.aborted) setResponse({ request: searchRequest, results });
      },
      (error) => {
        if (!controller.signal.aborted) setResponse({ request: searchRequest,
          error: knowledgeErrorMessage(error, t("Could not load knowledge notes for this gateway.")) });
      },
    );
    return () => controller.abort();
  }, [gatewayUrl, searchRequest]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearchRequest({ query: searchValue.trim() });
  }

  const close = () => setView({ kind: "library" });
  const currentResponse = response?.request === searchRequest ? response : null;

  return (
    <div className="space-y-4 p-4 text-slate-100">
      {view.kind === "editor" ? (
        <KnowledgeEditor gatewayUrl={gatewayUrl} onClose={close} onSaved={(saved) => {
          setView({ kind: "entry", id: saved.id, saved });
          setSearchRequest({ query: searchRequest.query });
        }} />
      ) : view.kind === "entry" ? (
        <>
          <button type="button" className={`${knowledgeButton} inline-flex items-center gap-1.5`} onClick={close}>
            <ArrowLeft size={15} aria-hidden="true" /> {t("Back to knowledge library")}
          </button>
          {view.saved ? (
            <>
              <p role="status" className="text-sm text-cyan-200">{t("Note saved.")}</p>
              <KnowledgeEntryView entry={view.saved} />
            </>
          ) : <KnowledgeEntryRequest key={view.id} gatewayUrl={gatewayUrl} id={view.id} />}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{t("Knowledge library")}</h2>
            <button type="button" className={`${knowledgePrimaryButton} inline-flex items-center gap-1.5`}
              onClick={() => setView({ kind: "editor" })}>
              <Plus size={15} aria-hidden="true" /> {t("Add note")}
            </button>
          </div>
          <form role="search" className="space-y-1.5" onSubmit={search}>
            <label className="grid gap-1 text-sm text-slate-200">
              {t("Search knowledge")}
              <input type="search" className={knowledgeInput} value={searchValue} maxLength={KNOWLEDGE_LIMITS.query}
                onChange={(event) => setSearchValue(event.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={`${knowledgeButton} inline-flex items-center gap-1.5`}>
                <Search size={14} aria-hidden="true" /> {t("Search")}
              </button>
              {searchRequest.query && (
                <button type="button" className={knowledgeButton} onClick={() => {
                  setSearchValue("");
                  setSearchRequest({ query: "" });
                }}>{t("Clear search")}</button>
              )}
            </div>
          </form>
          <section aria-busy={!currentResponse} className="space-y-2">
            <h3 className="text-sm font-semibold">{searchRequest.query ? t("Search results") : t("Recent notes")}</h3>
            {!currentResponse ? <p role="status" className="text-sm text-slate-400">{t("Loading notes…")}</p>
              : "error" in currentResponse ? (
                <div className="space-y-2">
                  <p role="alert" className="text-sm text-rose-300">{currentResponse.error}</p>
                  <button type="button" className={knowledgeButton} onClick={() => setSearchRequest({ query: searchRequest.query })}>{t("Retry")}</button>
                </div>
              ) : currentResponse.results.length === 0 ? (
                <p role="status" className="text-sm text-slate-400">
                  {searchRequest.query ? t("No notes matched your search.") : t("No notes have been saved yet.")}
                </p>
              ) : (
                <ul className="space-y-2">
                  {currentResponse.results.map((result) => (
                    <li key={result.id}>
                      <KnowledgeResult result={result} onOpen={() => setView({ kind: "entry", id: result.id })} />
                    </li>
                  ))}
                </ul>
              )}
          </section>
        </>
      )}
    </div>
  );
}

function KnowledgeResult({ result, onOpen }: { result: KnowledgeSearchResult; onOpen: () => void }) {
  const [clipboard, setClipboard] = useState<"idle" | "copied" | "manual">("idle");
  const sources = result.sources.length ? result.sources.map(sourceText) : [t("Manual note")];
  const text = `${result.title}\n\n${result.fragment}\n\n${t("Sources")}\n${sources.join("\n")}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setClipboard("copied");
    } catch {
      setClipboard("manual");
    }
  }

  return (
    <article className="space-y-2 rounded-lg border border-white/15 bg-white/5 p-3">
      <h4 className="text-sm font-semibold">
        <button type="button" className="break-words text-left text-cyan-200 underline decoration-cyan-400/50 hover:text-cyan-50"
          onClick={onOpen}>{result.title}</button>
      </h4>
      <p className="whitespace-pre-wrap break-words text-sm text-slate-200">{result.fragment}</p>
      <KnowledgeSources sources={result.sources} />
      <button type="button" className={`${knowledgeButton} inline-flex items-center gap-1.5`}
        onClick={() => void copy()}>
        <Copy size={14} aria-hidden="true" /> {t("Copy fragment with sources")}
      </button>
      {clipboard === "copied" && <p role="status" className="text-xs text-cyan-200">{t("Copied")}</p>}
      {clipboard === "manual" && (
        <label className="grid gap-1 text-xs text-slate-300">
          {t("Select and copy the fragment with its sources.")}
          <textarea className={`${knowledgeInput} resize-y`} rows={4} readOnly value={text}
            onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
    </article>
  );
}

function KnowledgeEntryRequest({ gatewayUrl, id }: { gatewayUrl: string; id: string }) {
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<({ revision: number } & ({ entry: KnowledgeEntry } | { error: string })) | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void readKnowledge(gatewayUrl, id, controller.signal).then(
      (entry) => {
        if (!controller.signal.aborted) setResponse({ revision, entry });
      },
      (error) => {
        if (!controller.signal.aborted) setResponse({ revision,
          error: knowledgeErrorMessage(error, t("Could not open the knowledge note.")) });
      },
    );
    return () => controller.abort();
  }, [gatewayUrl, id, revision]);

  if (response?.revision !== revision) return <p role="status" className="text-sm text-slate-400">{t("Loading note…")}</p>;
  if ("entry" in response) return <KnowledgeEntryView entry={response.entry} />;
  return (
    <div className="space-y-2">
      <p role="alert" className="text-sm text-rose-300">{response.error}</p>
      <button type="button" className={knowledgeButton} onClick={() => setRevision((value) => value + 1)}>{t("Retry")}</button>
    </div>
  );
}

function KnowledgeEntryView({ entry }: { entry: KnowledgeEntry }) {
  return (
    <article className="space-y-3">
      <h2 className="break-words text-base font-semibold text-slate-100">{entry.title}</h2>
      {entry.sections.map((section, index) => (
        <section key={index} className="space-y-2 rounded-lg border border-white/15 bg-white/5 p-3">
          <p className="whitespace-pre-wrap break-words text-sm text-slate-100">{section.content}</p>
          <KnowledgeSources sources={section.sources} />
          <time className="block text-xs text-slate-400" dateTime={section.createdAt}>
            {new Date(section.createdAt).toLocaleString(formatLocale(), { dateStyle: "medium", timeStyle: "short" })}
          </time>
        </section>
      ))}
    </article>
  );
}
