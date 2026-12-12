import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import React from "react";

import { GithubImmersiveScreen } from "@/features/office/screens/GithubImmersiveScreen";
import type { GitHubDashboardResponse, GitHubPullRequestDetail } from "@/lib/office/github";

vi.mock("@/features/agents/components/RunningAvatarLoader", () => ({ RunningAvatarLoader: () => null }));
vi.mock("@/features/office/screens/github/FileDiffModal", () => ({ FileDiffModal: () => null }));
vi.mock("@/features/office/screens/github/useBrowserPreview", () => ({ useBrowserPreview: () => ({ loading: false }) }));

const previous: GitHubPullRequestDetail = {
  repo: "example-org/old-project",
  number: 1,
  title: "Previously visible review",
  body: "Previous review details",
  author: "viewer",
  url: "https://github.com/example-org/old-project/pull/1",
  updatedAt: null,
  isDraft: false,
  labels: [],
  reviewDecision: null,
  headRefName: null,
  baseRefName: null,
  statusSummary: null,
  state: null,
  mergeable: null,
  headRefOid: null,
  statusChecks: [],
  reviews: [],
  comments: [],
  commits: [],
  files: [],
  diff: "",
  diffTruncated: false,
};

const dashboard: GitHubDashboardResponse = {
  ready: true,
  authState: "ready",
  viewerLogin: "viewer",
  currentRepoSlug: null,
  currentRepoPullRequests: [],
  reviewRequests: [previous],
  authoredPullRequests: [],
  message: null,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("clears a previously visible pull request after an owner-filtered refresh without reloading it", async () => {
  vi.stubGlobal("React", React);
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json(dashboard))
    .mockResolvedValueOnce(Response.json({ pullRequest: previous }))
    .mockResolvedValueOnce(Response.json({ ...dashboard, reviewRequests: [] }));
  vi.stubGlobal("fetch", fetchMock);

  render(<GithubImmersiveScreen />);
  expect(await screen.findByText("Previous review details")).toBeVisible();
  expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => {
    expect(screen.queryByText(/Previously visible review/)).not.toBeInTheDocument();
    expect(screen.queryByText("Previous review details")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
  expect(fetchMock.mock.calls.map(([request]) => request)).toEqual([
    "/api/office/github",
    "/api/office/github?repo=example-org%2Fold-project&number=1",
    "/api/office/github",
  ]);
});
