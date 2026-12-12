export const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const GITHUB_REPO_NAME = /^[A-Za-z0-9_.-]{1,100}$/;

export function normalizeGitHubProject(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const [owner, repo, extra] = value.trim().split("/");
  if (extra !== undefined || !repo || !GITHUB_REPO_NAME.test(repo) ||
      repo === "." || repo === ".." ||
      owner.length > 39 || !GITHUB_OWNER_PATTERN.test(owner)) return null;
  return `${owner.toLowerCase()}/${repo.toLowerCase()}`;
}

export function githubPullRequestSource(project: string, number: number): string | null {
  const repo = normalizeGitHubProject(project);
  if (!repo || !Number.isSafeInteger(number) || number < 1) return null;
  return `https://github.com/${repo}/pull/${number}`;
}
