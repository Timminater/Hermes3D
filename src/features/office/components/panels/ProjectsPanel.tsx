"use client";

import { formatLocale, t, tError } from "@/i18n";

import { type FormEvent, useEffect, useState } from "react";
import { ExternalLink, Github, RefreshCw } from "lucide-react";

import { buildProjectBriefing } from "@/features/office/projects/projectBriefing";
import type { useOfficeProject } from "@/features/office/hooks/useOfficeProject";
import type { TaskBoardCard } from "@/features/office/tasks/types";
import { normalizeGitHubProject } from "@/lib/office/githubProject";
import type { GitHubDashboardResponse } from "@/lib/office/github";

const buttonClass = "rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-50";

export function ProjectsPanel({
  preference,
  tasks,
  tasksLoading,
  tasksError,
  onOpenTask,
}: {
  preference: ReturnType<typeof useOfficeProject>;
  tasks: TaskBoardCard[];
  tasksLoading: boolean;
  tasksError: string | null;
  onOpenTask: (cardId: string) => void;
}) {
  const { project, ready, key } = preference;
  const [draft, setDraft] = useState(project ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: string | null) {
    if (saving || !ready) return;
    setSaving(true);
    setError(null);
    try {
      await preference.save(next);
      setDraft(next ?? "");
    } catch (error) {
      setError(error instanceof Error ? error.message : t("Could not save the active project."));
    } finally {
      setSaving(false);
    }
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = normalizeGitHubProject(draft);
    if (!next) {
      setError(t("Enter a GitHub repository as owner/repo."));
      return;
    }
    void save(next);
  }

  return (
    <div className="space-y-5 p-4 text-white">
      <form className="space-y-2" onSubmit={apply}>
        <label htmlFor="active-github-project" className="text-sm font-semibold">{t("Active GitHub project")}</label>
        <input
          id="active-github-project"
          className="w-full rounded-md border border-white/15 bg-black/20 px-3 py-2 text-sm placeholder:text-white/40"
          placeholder={t("owner/repo")}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          disabled={!ready || saving}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={buttonClass} disabled={!ready || saving}>
            {saving ? t("Saving…") : t("Set project")}
          </button>
          <button type="button" className={buttonClass} disabled={!ready || !project || saving}
            onClick={() => void save(null)}>
            {t("Clear filter")}
          </button>
        </div>
        {error ? <p role="alert" className="text-sm text-rose-300">{tError(error)}</p> : null}
        {preference.error ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-rose-300">{tError(preference.error)}</p>
            <button type="button" className={buttonClass} onClick={preference.retry}>{t("Retry")}</button>
          </div>
        ) : null}
        <p className="break-all text-xs text-white/65" role="status">
          {ready ? project ? t("Active · {project}", { project }) : t("All projects") : !key ? t("Select a gateway to set a project.") :
            !preference.error ? t("Loading project settings…") : null}
        </p>
      </form>

      {project ? (
        <ProjectBriefing key={project} project={project} tasks={tasks}
          tasksLoading={tasksLoading} tasksError={tasksError} onOpenTask={onOpenTask} />
      ) : ready ? (
        <p className="text-sm text-white/65">{t("Set a project to see its daily briefing.")}</p>
      ) : null}
    </div>
  );
}

function ProjectBriefing({ project, tasks, tasksLoading, tasksError, onOpenTask }: {
  project: string;
  tasks: TaskBoardCard[];
  tasksLoading: boolean;
  tasksError: string | null;
  onOpenTask: (cardId: string) => void;
}) {
  const [revision, setRevision] = useState(0);
  const [github, setGithub] = useState<{ data?: GitHubDashboardResponse; error?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ project });
    void fetch(`/api/office/github?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json() as GitHubDashboardResponse & { error?: string };
        if (!response.ok || !data.ready) throw new Error(data.error || data.message || t("GitHub data is unavailable."));
        if (normalizeGitHubProject(data.currentRepoSlug) !== project) {
          throw new Error(t("GitHub did not confirm the active repository."));
        }
        if (!controller.signal.aborted) setGithub({ data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setGithub({ error: error instanceof Error ? error.message : t("GitHub data is unavailable.") });
        }
      });
    return () => controller.abort();
  }, [project, revision]);

  const today = new Date();
  const sections = buildProjectBriefing({ project, tasks, today, pullRequests: github?.data?.currentRepoPullRequests ?? [] });

  return (
    <section className="space-y-3 border-t border-white/10 pt-4" aria-labelledby="daily-project-briefing">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="daily-project-briefing" className="font-semibold">{t("Daily briefing")}</h2>
          <p className="text-xs text-white/65">{today.toLocaleDateString(formatLocale(), { dateStyle: "long" })}</p>
        </div>
        <button type="button" className={buttonClass} aria-label={t("Refresh GitHub sources")} disabled={!github}
          onClick={() => { setGithub(null); setRevision((value) => value + 1); }}>
          <RefreshCw className="size-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-3 text-xs">
        {github?.data && (
          <a href={`https://github.com/${project}/pulls`} target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1 text-sky-300 underline underline-offset-2">
            <Github className="size-3" />{" "}{t("Pull requests")}{" "}<ExternalLink className="size-3" />
          </a>
        )}
        {github?.error ? <p role="status" className="w-full break-words text-amber-200">GitHub · {tError(github.error)}</p> : null}
        {!github ? <p role="status" className="text-white/65">{t("Loading GitHub sources…")}</p> : null}
        {tasksLoading ? <p role="status" className="text-white/65">{t("Loading task evidence…")}</p> : null}
        {tasksError ? <p role="status" className="w-full break-words text-amber-200">{t("Task sync ·")}{" "}{tError(tasksError)}</p> : null}
      </div>
      {sections.map(({ title, items }) => (
        <div key={title} className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
          <h3 className="text-sm font-semibold">{title}</h3>
          {items.length > 0 ? (
            <ul className="mt-1 divide-y divide-white/10">
              {items.map(({ title, detail, source }) => (
                <li key={source.type === "pull" ? source.url : source.id} className="space-y-1 py-2">
                  <p className="break-words text-sm">{title}</p>
                  <p className="text-xs text-white/65">{detail}</p>
                  {source.type === "pull" ? (
                    <a href={source.url} target="_blank" rel="noreferrer" className="text-xs text-sky-300 underline underline-offset-2">
                      GitHub #{source.number}
                    </a>
                  ) : (
                    <a href="#office-task-board" className="text-xs text-sky-300 underline underline-offset-2"
                      onClick={(event) => { event.preventDefault(); onOpenTask(source.id); }}>
                      {t("Open task")}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-xs text-white/60">{t("No matching evidence.")}</p>}
        </div>
      ))}
    </section>
  );
}
