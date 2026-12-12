import { type FormEvent, useId, useState } from "react";

import { t } from "@/i18n";
import { KNOWLEDGE_LIMITS, type KnowledgeEntry, type KnowledgeProposal, type KnowledgeSourceKind } from "@/lib/office/knowledge";

import { KnowledgeSources, knowledgeButton, knowledgeInput, knowledgePrimaryButton } from "./KnowledgeSources";
import { decideKnowledge, knowledgeErrorMessage, KnowledgeRequestError, knowledgeWebUrl, proposeKnowledge, type KnowledgeDecision } from "./knowledgeClient";

const focusHeading = (heading: HTMLHeadingElement | null) => heading?.focus();

export function KnowledgeEditor({ gatewayUrl, onSaved, onClose }: {
  gatewayUrl: string;
  onSaved: (entry: KnowledgeEntry) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [kind, setKind] = useState<KnowledgeSourceKind>("manual");
  const [sourceLabel, setSourceLabel] = useState("");
  const [reference, setReference] = useState("");
  const [review, setReview] = useState<KnowledgeProposal | null>(null);
  const [targetId, setTargetId] = useState("");
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<KnowledgeDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const matchesId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || review) return;
    setError(null);
    setNotice(null);
    const label = sourceLabel.trim();
    const sourceReference = reference.trim();
    if (!title.trim() || !content.trim()) {
      setError(t("Enter a title and note text."));
      return;
    }
    if (kind !== "manual" && !label) {
      setError(t("Enter a source name."));
      return;
    }
    if (kind === "url" && !knowledgeWebUrl(sourceReference)) {
      setError(t("Enter a valid HTTP or HTTPS source URL."));
      return;
    }
    setPending(true);
    try {
      const source = { kind, label, reference: kind === "manual" ? undefined : sourceReference || undefined };
      setReview(await proposeKnowledge(gatewayUrl, { title, content, sources: label ? [source] : [] }));
      setTargetId("");
    } catch (failure) {
      setError(knowledgeErrorMessage(failure, t("Could not prepare the note for review.")));
    } finally {
      setPending(false);
    }
  }

  async function decide(decision: KnowledgeDecision) {
    if (!review || pending) return;
    setPending(true);
    setError(null);
    try {
      const entry = await decideKnowledge(gatewayUrl, review.id, decision);
      setRetry(null);
      if (entry) {
        onSaved(entry);
      } else {
        setReview(null);
        setNotice(t("Proposal cancelled."));
      }
    } catch (failure) {
      if (failure instanceof KnowledgeRequestError && failure.code === "gateway_changed") {
        setRetry(null);
        setReview(null);
        setError(knowledgeErrorMessage(failure, t("Could not prepare the note for review.")));
      } else if (failure instanceof KnowledgeRequestError && (failure.status === 409 || failure.status === 410)) {
        setRetry(null);
        setReview(null);
        setError(t("The proposal expired or the notes changed. Review the draft again."));
      } else if (failure instanceof KnowledgeRequestError && failure.code === "knowledge_full") {
        setRetry(null);
        setError(t("The knowledge library is full."));
      } else {
        setRetry(decision);
        setError(t("Studio could not confirm the action. Retry to check the result."));
      }
    } finally {
      setPending(false);
    }
  }

  if (review) {
    return (
      <section className="space-y-4" aria-busy={pending}>
        <h2 key="review" ref={focusHeading} tabIndex={-1} className="text-base font-semibold text-slate-100">{t("Review proposal")}</h2>
        <div className="space-y-3 rounded-lg border border-cyan-400/20 bg-cyan-500/5 p-3">
          <h3 className="break-words font-semibold text-cyan-50">{review.title}</h3>
          <p className="whitespace-pre-wrap break-words text-sm text-slate-100">{review.content}</p>
          <KnowledgeSources sources={review.sources} />
        </div>
        {review.matches.length > 0 ? (
          <fieldset className="space-y-2" disabled={pending || Boolean(retry)}>
            <legend className="mb-1 text-sm font-semibold text-slate-100">{t("Related notes")}</legend>
            {review.matches.map((match) => (
              <label key={match.id}
                className="flex cursor-pointer items-start gap-2 rounded-md border border-white/15 p-2 text-sm text-slate-200 has-checked:border-cyan-400/50 has-checked:bg-cyan-500/10">
                <input type="radio" name={matchesId} value={match.id} className="mt-1 shrink-0 accent-cyan-300"
                  checked={targetId === match.id} onChange={() => setTargetId(match.id)} />
                <span className="min-w-0 break-words">
                  <span className="block font-medium">{match.title}</span>
                  {match.duplicate && <span className="block text-xs font-medium text-amber-200">{t("Possible duplicate")}</span>}
                  <span className="block whitespace-pre-wrap text-xs text-slate-400">{match.fragment}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : <p className="text-sm text-slate-400">{t("No related notes found.")}</p>}
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        {pending && <p role="status" className="text-sm text-slate-300">{t("Waiting for confirmation…")}</p>}
        <div className="flex flex-wrap gap-2">
          {retry ? (
            <button type="button" className={knowledgePrimaryButton} disabled={pending} onClick={() => void decide(retry)}>{t("Retry")}</button>
          ) : (
            <>
              <button type="button" className={knowledgePrimaryButton} disabled={pending}
                onClick={() => void decide({ action: "create" })}>{t("Save new note")}</button>
              {review.matches.length > 0 && (
                <button type="button" className={knowledgeButton} disabled={pending || !targetId}
                  onClick={() => void decide({ action: "append", targetId })}>{t("Append to selected note")}</button>
              )}
              <button type="button" className={knowledgeButton} disabled={pending}
                onClick={() => void decide({ action: "cancel" })}>{t("Cancel proposal")}</button>
            </>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      <h2 key="draft" ref={focusHeading} tabIndex={-1} className="text-base font-semibold text-slate-100">{t("Add note")}</h2>
      <form className="space-y-3" onSubmit={(event) => void submit(event)}>
        <fieldset className="space-y-3" disabled={pending}>
          <label className="grid gap-1 text-sm text-slate-200">
            {t("Title")}
            <input className={knowledgeInput} value={title} maxLength={KNOWLEDGE_LIMITS.title} required
              onChange={(event) => setTitle(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm text-slate-200">
            {t("Note")}
            <textarea className={`${knowledgeInput} resize-y`} rows={6} value={content} maxLength={KNOWLEDGE_LIMITS.content} required
              onChange={(event) => setContent(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm text-slate-200">
            {t("Source type")}
            <select className={knowledgeInput} value={kind} onChange={(event) => {
              setKind(event.target.value as KnowledgeSourceKind);
              setReference("");
            }}>
              <option value="manual">{t("Manual note")}</option>
              <option value="chat">{t("Chat")}</option>
              <option value="standup">{t("Standup")}</option>
              <option value="url">{t("Web link")}</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm text-slate-200">
            {kind === "manual" ? t("Source name (optional)") : t("Source name")}
            <input className={knowledgeInput} value={sourceLabel} maxLength={KNOWLEDGE_LIMITS.sourceLabel}
              required={kind !== "manual"} onChange={(event) => setSourceLabel(event.target.value)} />
          </label>
          {kind !== "manual" && (
            <label className="grid gap-1 text-sm text-slate-200">
              {kind === "url" ? t("Source URL") : t("Source reference (optional)")}
              <input className={knowledgeInput} value={reference} required={kind === "url"}
                type={kind === "url" ? "url" : "text"}
                maxLength={kind === "url" ? KNOWLEDGE_LIMITS.sourceUrl : KNOWLEDGE_LIMITS.sourceReference}
                onChange={(event) => setReference(event.target.value)} />
            </label>
          )}
        </fieldset>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        {notice && <p role="status" className="text-sm text-slate-300">{notice}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={knowledgePrimaryButton} disabled={pending}>
            {pending ? t("Preparing review…") : t("Review note")}
          </button>
          <button type="button" className={knowledgeButton} disabled={pending} onClick={onClose}>{t("Discard draft")}</button>
        </div>
      </form>
    </section>
  );
}
