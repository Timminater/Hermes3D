// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/office/github/route";

const spawnSync = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawnSync }));

const allowed = "Example-Org/app";
const denied = "example-org-other/private";
const url = "http://localhost/api/office/github";
const pullRequest = (repo: string) => ({
  number: 12,
  title: repo,
  url: `https://github.com/${repo}/pull/12`,
  repository: { nameWithOwner: repo },
});
const detail = (repo: string, project?: string) => GET(new Request(`${url}?${new URLSearchParams({ repo, number: "12", ...(project ? { project } : {}) })}`));
const submit = (body: object) => POST(new Request(url, { method: "POST", body: JSON.stringify(body) }));

function fakeGh({ remote = denied, canonical = allowed, canonicalStatus = 0, githubStatus = 0, repoRows = [pullRequest(remote)] } = {}) {
  const result = (stdout = "", status = 0, stderr = "") => ({ status, stdout, stderr });
  spawnSync.mockImplementation((command: string, args: string[]) => {
    if (command === "git" && args[0] === "remote") return result(`https://github.com/${remote}.git\n`);
    if (command !== "gh") throw new Error(`Unexpected subprocess ${command}`);
    const [noun, verb] = args;
    if (noun === "--version") return result("gh version 2.90.0");
    if (noun === "api" && verb === "user") return result("studio-viewer\n");
    if (noun === "api" && verb === "graphql") return result(canonical, canonicalStatus);
    if (noun === "search") return result(JSON.stringify([
      pullRequest(allowed),
      pullRequest(denied),
      { ...pullRequest(allowed), url: pullRequest(denied).url },
    ]));
    if (noun === "pr" && verb === "list") return result(JSON.stringify(repoRows));
    if (noun === "pr" && verb === "view") {
      if (args.includes("--jq")) return result("abcdef\n");
      return result(JSON.stringify(pullRequest(allowed)));
    }
    if (noun === "pr" && verb === "diff") return result("sample diff");
    if (noun === "api" && verb.endsWith("/files")) return result("[[]]");
    if ((noun === "pr" && verb === "review") || (noun === "api" && verb.endsWith("/comments"))) {
      return result("", githubStatus, githubStatus ? "GitHub denied permission" : "");
    }
    throw new Error(`Unexpected fake gh call: ${args.join(" ")}`);
  });
}

const ghCalls = () => spawnSync.mock.calls.filter(([command]) => command === "gh").map(([, args]) => args as string[]);

beforeEach(() => {
  spawnSync.mockReset();
  vi.stubEnv("STUDIO_GITHUB_OWNERS", " Example-Org, team2, EXAMPLE-ORG ");
  fakeGh();
});
afterEach(() => vi.unstubAllEnvs());

describe("Studio GitHub owner allowlist", () => {
  it("scopes both searches before execution and filters their output and the denied checkout", async () => {
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    const dashboard = await response.json();
    expect(dashboard.currentRepoSlug).toBeNull();
    expect(dashboard.currentRepoPullRequests).toEqual([]);
    expect(dashboard.reviewRequests.map((pr: { repo: string }) => pr.repo)).toEqual([allowed]);
    expect(dashboard.authoredPullRequests.map((pr: { repo: string }) => pr.repo)).toEqual([allowed]);
    const searches = ghCalls().filter(([command]) => command === "search");
    expect(searches).toHaveLength(2);
    for (const search of searches) {
      expect(search.slice(-4)).toEqual(["--owner", "example-org", "--owner", "team2"]);
    }
    expect(ghCalls().some((args) => args[0] === "pr" && args[1] === "list")).toBe(false);
  });

  it.each([
    { canonical: denied, canonicalStatus: 0 },
    { canonical: "", canonicalStatus: 0 },
    { canonical: "", canonicalStatus: 1 },
  ])("keeps scoped queues available when the local origin resolves to $canonical (exit $canonicalStatus)", async (lookup) => {
    fakeGh({ remote: "Example-Org/old-app", ...lookup });
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    const dashboard = await response.json();
    expect(dashboard).toMatchObject({
      ready: true,
      currentRepoSlug: null,
      currentRepoPullRequests: [],
      reviewRequests: [{ repo: allowed }],
      authoredPullRequests: [{ repo: allowed }],
    });
    const calls = ghCalls();
    expect(calls.some(([noun, verb]) => noun === "api" && verb === "graphql")).toBe(true);
    expect(calls.some(([noun, verb]) => noun === "pr" && verb === "list")).toBe(false);
    const searches = calls.filter(([noun]) => noun === "search");
    expect(searches).toHaveLength(2);
    for (const search of searches) {
      expect(search.slice(-4)).toEqual(["--owner", "example-org", "--owner", "team2"]);
    }
  });

  it.each([denied, "example-org", "example-org/../private", "example-org/%2e%2e", "example-org/..", "example-org/app?repo=private"])(
    "refuses detail, review and inline-comment requests for %s before invoking GitHub",
    async (repo) => {
      const responses = await Promise.all([
        detail(repo),
        submit({ repo, number: 12, action: "APPROVE" }),
        submit({ repo, number: 12, path: "test.txt", line: 1, side: "RIGHT", body: "Check this" }),
      ]);
      for (const response of responses) {
        expect(response.ok).toBe(false);
        expect((await response.json()).error).toMatch(/outside the allowed GitHub owners/);
      }
      expect(spawnSync).not.toHaveBeenCalled();
    },
  );

  it.each(["", "  ", ",", "example-org,", "example-org,,team2", "example-org, invalid/owner", "*"])(
    "fails closed with an invalid owner list %j",
    async (config) => {
      vi.stubEnv("STUDIO_GITHUB_OWNERS", config);
      const responses = await Promise.all([GET(new Request(url)), detail(allowed), submit({ repo: allowed, number: 12, action: "APPROVE" })]);
      for (const response of responses) {
        expect(response.ok).toBe(false);
        expect((await response.json()).error).toMatch(/must contain comma-separated GitHub owner names/);
      }
      expect(spawnSync).not.toHaveBeenCalled();
    },
  );

  it("retains the upstream checkout, detail and searches without configuration", async () => {
    vi.stubEnv("STUDIO_GITHUB_OWNERS", undefined);
    const dashboard = await (await GET(new Request(url))).json();
    expect(dashboard.currentRepoSlug).toBe(denied);
    expect(dashboard.currentRepoPullRequests[0].repo).toBe(denied);
    expect(dashboard.reviewRequests.map((pr: { repo: string }) => pr.repo)).toContain(denied);
    expect((await detail(denied)).ok).toBe(true);
    expect(ghCalls().flat()).not.toContain("--owner");
    expect(ghCalls().flat()).not.toContain("graphql");
  });

  it("reads and reviews an actual allowed repo case-insensitively with existing permissions", async () => {
    fakeGh({ remote: allowed, githubStatus: 1 });
    const response = await GET(new Request(url));
    expect(response.ok).toBe(true);
    expect(await response.json()).toMatchObject({
      currentRepoSlug: allowed,
      currentRepoPullRequests: [{ repo: allowed }],
    });
    expect((await detail(allowed.toUpperCase())).ok).toBe(true);
    expect(ghCalls()).toContainEqual(["pr", "diff", "12", "--repo", allowed.toUpperCase()]);
    expect(ghCalls()).toContainEqual(["api", `repos/${allowed.toUpperCase()}/pulls/12/files`, "--paginate", "--slurp"]);
    const review = await submit({ repo: allowed.toLowerCase(), number: 12, action: "APPROVE" });
    expect(review.ok).toBe(false);
    expect((await review.json()).error).toBe("GitHub denied permission");
    expect(ghCalls()).toContainEqual(["pr", "review", "12", "--repo", allowed.toLowerCase(), "--approve"]);
  });

  it("requires a current matching repository before reading or acting on an old alias", async () => {
    fakeGh({ canonical: denied });
    expect((await detail(allowed)).ok).toBe(false);
    expect((await submit({ repo: allowed, number: 12, action: "APPROVE" })).ok).toBe(false);
    expect((await submit({ repo: allowed, number: 12, path: "test.txt", line: 1, side: "RIGHT", body: "Check this" })).ok).toBe(false);
    expect(ghCalls().every(([noun]) => noun !== "pr")).toBe(true);
    expect(ghCalls().some(([noun, endpoint]) => noun === "api" && endpoint.endsWith("/comments"))).toBe(false);
    const lookups = ghCalls().filter(([noun, verb]) => noun === "api" && verb === "graphql");
    expect(lookups).toHaveLength(3);
    expect(lookups.every((args) => args.join(" ").includes("followRenames: false"))).toBe(true);
  });

  it("uses the active repository for every project query and filters unexpected output", async () => {
    const otherAllowed = "team2/app";
    fakeGh({
      repoRows: [pullRequest(allowed), pullRequest(otherAllowed), {
        ...pullRequest(allowed), url: pullRequest(otherAllowed).url,
      }],
    });
    const response = await GET(new Request(`${url}?project=${allowed}`));
    expect(response.ok).toBe(true);
    const dashboard = await response.json();
    expect(dashboard).toMatchObject({
      currentRepoSlug: allowed.toLowerCase(),
      currentRepoPullRequests: [{ repo: allowed }],
      reviewRequests: [{ repo: allowed }],
      authoredPullRequests: [{ repo: allowed }],
    });
    expect(spawnSync.mock.calls.every(([command]) => command !== "git")).toBe(true);
    const repositoryCalls = ghCalls().filter(([noun]) => noun === "pr" || noun === "search");
    expect(repositoryCalls).toHaveLength(3);
    for (const call of repositoryCalls) {
      expect(call[call.indexOf("--repo") + 1]).toBe(allowed.toLowerCase());
    }
  });

  it("refuses a forbidden project or invalid slug before any subprocess", async () => {
    for (const project of [denied, "example-org/..", ""]) {
      expect((await GET(new Request(`${url}?project=${project}`))).status).toBe(400);
    }
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it("rejects a project alias and never falls back to a different repository", async () => {
    fakeGh({ canonical: denied });
    expect((await GET(new Request(`${url}?project=${allowed}`))).status).toBe(400);
    expect(ghCalls().every(([noun]) => noun !== "pr" && noun !== "search")).toBe(true);
  });

  it("keeps detail, review and inline-comment requests within the active repository after an alias changes", async () => {
    vi.stubEnv("STUDIO_GITHUB_OWNERS", undefined);
    const review = { number: 12, action: "APPROVE", project: allowed };
    const comment = { number: 12, path: "test.txt", line: 1, side: "RIGHT", body: "Check this", project: allowed };
    for (const response of await Promise.all([detail(denied, allowed), submit({ ...review, repo: denied }), submit({ ...comment, repo: denied })])) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "Pull request is outside the active GitHub project." });
    }
    expect(spawnSync).not.toHaveBeenCalled();

    fakeGh({ canonical: denied });
    for (const response of await Promise.all([detail(allowed, allowed), submit({ ...review, repo: allowed }), submit({ ...comment, repo: allowed })])) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: expect.stringContaining("current name") });
    }
    expect(ghCalls().every(([noun, path]) => noun !== "pr" && !path?.endsWith("/comments"))).toBe(true);
  });
});
