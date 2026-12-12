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
const detail = (repo: string) => GET(new Request(`${url}?${new URLSearchParams({ repo, number: "12" })}`));
const submit = (body: object) => POST(new Request(url, { method: "POST", body: JSON.stringify(body) }));

function fakeGh({ remote = denied, canonical = allowed, githubStatus = 0 } = {}) {
  const result = (stdout = "", status = 0, stderr = "") => ({ status, stdout, stderr });
  spawnSync.mockImplementation((command: string, args: string[]) => {
    if (command === "git" && args[0] === "remote") return result(`https://github.com/${remote}.git\n`);
    if (command !== "gh") throw new Error(`Unexpected subprocess ${command}`);
    const [noun, verb] = args;
    if (noun === "--version") return result("gh version 2.90.0");
    if (noun === "api" && verb === "user") return result("studio-viewer\n");
    if (noun === "api" && verb === "graphql") return result(canonical);
    if (noun === "search") return result(JSON.stringify([
      pullRequest(allowed),
      pullRequest(denied),
      { ...pullRequest(allowed), url: pullRequest(denied).url },
    ]));
    if (noun === "pr" && verb === "list") return result(JSON.stringify([pullRequest(remote)]));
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
    expect((await GET(new Request(url))).ok).toBe(true);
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
    expect(ghCalls().every(([noun]) => noun !== "pr")).toBe(true);
    const lookups = ghCalls().filter(([noun, verb]) => noun === "api" && verb === "graphql");
    expect(lookups).toHaveLength(2);
    expect(lookups.every((args) => args.join(" ").includes("followRenames: false"))).toBe(true);
  });
});
