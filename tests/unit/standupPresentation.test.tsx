import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { StandupImmersiveScreen } from "@/features/office/screens/StandupImmersiveScreen";
import { loadGitHubDashboard } from "@/lib/office/github";
import { formatStandupActionEvidence, getStandupActionSources } from "@/lib/office/standup/handoff";
import { formatStandupSpeech } from "@/lib/office/standup/presentation";
import { buildStandupMeeting } from "@/lib/office/standup/service";
import type { StandupConfig } from "@/lib/office/standup/types";

vi.mock("@/lib/office/github", () => ({ loadGitHubDashboard: vi.fn() }));

const originalLang = document.documentElement.lang;
const config: StandupConfig = {
  schedule: {
    enabled: false, cronExpr: "", timezone: "UTC", speakerSeconds: 8,
    autoOpenBoard: false, lastAutoRunAt: null,
  },
  jira: { enabled: false, baseUrl: "", email: "", apiToken: "", projectKey: "", jql: "" },
  manualByAgentId: {},
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.lang = originalLang;
});

it("localizes generated current work and preserves matching agent text and old handoffs", async () => {
  vi.mocked(loadGitHubDashboard).mockReturnValue({
    ready: true, authState: "ready", viewerLogin: null, currentRepoSlug: null,
    currentRepoPullRequests: [], reviewRequests: [], authoredPullRequests: [], message: null,
  });
  const task = "Reviewing current work.";
  const meeting = await buildStandupMeeting({
    config,
    trigger: "manual",
    agents: [
      { agentId: "first", name: "First" },
      { agentId: "second", name: "Second", latestPreview: task },
    ],
  });
  const [first, second] = meeting.cards;
  expect(first.currentTask).toBe(task);
  expect(first.speech).toBe(`First: ${task}`);

  document.documentElement.lang = "nl";
  render(<StandupImmersiveScreen meeting={meeting} onClose={vi.fn()} />);
  expect(screen.getByText("Huidige werkzaamheden bekijken.")).toBeVisible();
  expect(screen.getByText(task)).toBeVisible();
  expect(formatStandupSpeech(first)).toBe("First: Huidige werkzaamheden bekijken.");
  expect(formatStandupSpeech(second)).toBe(second.speech);

  const completed = { ...meeting, phase: "complete", completedAt: meeting.startedAt } as const;
  expect(getStandupActionSources(completed).map((source) => source.id)).toEqual(["second:work"]);
  const legacyCard = { ...second, generatedCopy: undefined };
  expect(getStandupActionSources({ ...completed, cards: [legacyCard] })).toEqual([]);
  expect(formatStandupSpeech(legacyCard)).toBe(second.speech);
});

it("localizes generated Jira and GitHub labels without changing Kanban evidence", async () => {
  vi.mocked(loadGitHubDashboard).mockReturnValue({
    ready: true, authState: "ready", viewerLogin: null, currentRepoSlug: "fixture/project",
    currentRepoPullRequests: [{
      number: 1, title: "PR title", url: "https://github.com/fixture/project/pull/1",
      repo: "fixture/project", author: "analyst", updatedAt: null, isDraft: false,
      labels: [], reviewDecision: null, headRefName: null, baseRefName: null, statusSummary: "1 failing",
    }],
    reviewRequests: [], authoredPullRequests: [], message: null,
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    issues: [{ key: "TEST-1" }, { key: "TEST-2", fields: { summary: "Untitled issue", status: { name: "Unknown" } } }],
  })));
  const meeting = await buildStandupMeeting({
    config: {
      ...config,
      jira: { enabled: true, baseUrl: "https://fixture.atlassian.net", email: "fixture@example.com",
        apiToken: "fixture", projectKey: "TEST", jql: "" },
    },
    trigger: "manual",
    agents: [{ agentId: "first", name: "Analyst" }],
  });
  const [card] = meeting.cards;
  expect(card.currentTask).toBe("Untitled issue");
  expect(card.blockers).toEqual(["GitHub checks are failing."]);

  document.documentElement.lang = "nl";
  render(<StandupImmersiveScreen meeting={meeting} onClose={vi.fn()} />);
  expect(screen.getAllByText("Issue zonder titel")).toHaveLength(2);
  expect(screen.getByText("Untitled issue")).toBeVisible();
  expect(screen.getByText("Unknown")).toBeVisible();
  expect(screen.getByText("Onbekend")).toBeVisible();
  expect(screen.getByText("Er mislukken controles op GitHub.")).toBeVisible();
  expect(formatStandupSpeech(card)).toBe("Analyst: Issue zonder titel. Er mislukken controles op GitHub.");
  const sources = getStandupActionSources({ ...meeting, phase: "complete", completedAt: meeting.startedAt });
  expect(sources.map((source) => source.evidence)).toEqual(["Untitled issue", "GitHub checks are failing."]);
  expect(sources.map(formatStandupActionEvidence)).toEqual(["Issue zonder titel", "Er mislukken controles op GitHub."]);
});
