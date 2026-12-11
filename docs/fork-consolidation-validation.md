# Integration validation

## Baseline

The separate clean worktree at `beb76292747b816ef317aa6f9a3992e0014f81d9` used Node 24.22.3, npm 11.19.1, the committed lockfile and Vitest 4.0.18 on Linux. Tests used local fixtures. Upstream contract inspection used the Hermes Agent source at `9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132`.

| Command | Baseline result |
| --- | --- |
| `npm ci --cache /workspace/work/npm-cache --no-audit --no-fund` | Installed 643 packages. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed with 9 warnings. |
| `npm run test -- --run --maxWorkers=3` | 1,222 passed, 2 failed across 184 files. The original include pattern collects only `.test.ts`. |
| `npm run build` | Failed while fetching Bebas Neue, IBM Plex Mono and IBM Plex Sans from Google Fonts. |

The semantic color guard found raw hue classes in the existing UI. The local media symlink test attempted to create a fixture in the account's real home directory. The environment denied directory creation before the assertion ran.

## Manual native smoke test

Use two disposable profiles and an isolated office. Select a local test model. Verify the backend session history from a second client after each step.

1. Open a session for each profile and send distinguishable messages. Reload the office and resume each stored session. Check that the other profile's transcript and model selection stay independent.
2. Select a model with a slash or colon in its name. Force a rejected model update and confirm the last acknowledged selection is still displayed.
3. Trigger a harmless approval in each session. Exercise allow once, allow always and deny. Disconnect while a decision is pending. Reconnect, cancel the request on the backend, then check that a late decision cannot affect a new request.
4. Create a test task and interrupt the response. Retry with the same request identity and count backend tasks. Start an external worker and reconnect during output. Check run continuity and native task status after the chat completes.
5. On one test profile create a disabled cron job, verify its owner from the other profile and remove it from its owning profile. Test execution only with a local, harmless job.
6. Write an allowed file to one disposable profile, reopen it in a fresh session and compare its content. Disable a test skill and inspect the active prompt. Verify the other profile's files and skill choices remain independent.
