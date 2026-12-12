# Validation for the three follow-up phases

## Combined application revision

[Checks for `e7abed2e638322f62a5175ea9453fb39c0344071`](https://github.com/Timminater/Hermes3D/actions/runs/48967206412) passed on Ubuntu with Node 22.22.1. ESLint reported zero errors and nine warnings. TypeScript, all **1,500 tests across 237 files**, the production build (33 routes) and the dev-server smoke passed. The browser and Docker checks below use the same application revision.

## Baseline and integration

The [earlier integration record](../fork-consolidation-validation.md) covers the original 32 entries. The starting revision for this extension was [336b7a1](https://github.com/Timminater/Hermes3D/actions/runs/48962322407), with 1,421 passing tests. All 18 primary revisions, the two additional team-run references and their license files were retrieved by exact commit. The [module register](status.json) separates implementation from validation and records outstanding checks.

The first combined check at `40b0a45` found a test double whose gap callback omitted the gateway sequence numbers. Commit `51ddb19` corrected the fixture. The [next check](https://github.com/Timminater/Hermes3D/actions/runs/48964980392) passed 1,456 tests. The [first run containing all 18 changes](https://github.com/Timminater/Hermes3D/actions/runs/48965836046) at `e058a72` passed lint with nine warnings, typecheck, 1,484 tests in 234 files including TSX, the production build with 33 routes and the server smoke.

Run the same checks from a fresh checkout with Node 22.22.1 and the committed lockfile.

```sh
npm ci --ignore-scripts
npm run lint
npm run typecheck
npm run test -- --run
npm run build
npm run smoke:dev-server
```

After independent review, [e7dfe98](https://github.com/Timminater/Hermes3D/actions/runs/48966831299) passed 1,500 tests across 237 files, lint, typecheck, production build and dev-server smoke. The review addressed late approval responses, adapter restarts, chat event replay, stale board and roster data, GitHub repository aliases, Courtyard camera targets, saved workstation IDs and compact controls.

## Hermes Agent

We used [Hermes Agent 9c2fd4d](https://github.com/NousResearch/hermes-agent/commit/9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132), CPython 3.14 and Studio `44b9961` on Linux. A temporary harness started a real gateway and a scripted OpenAI-compatible endpoint on loopback with two disposable profiles. It denied external network calls and restricted the terminal fixture to a fixed echo marker. The scratch harness and transcripts were kept out of the repository.

- **R35** Two replies in one session reported 4 and 9 output tokens as the cumulative output advanced from 4 to 13. A real `delegate_task` produced a scoped child count of 1 then 0. The parent reported 5 tokens from two model calls. The separate child’s 6 tokens were excluded. The child finished before parent settlement. Detached events after parent settlement, replay epochs and gaps were exercised in unit tests.
- **R36** The native dispatcher started a detached worker. The desk monitor matched its `owner_admitted` session, showed the tool call and the marker `STUDIO_FIXTURE_TERMINAL` with exit 0, and cleared the preview at completion. Another profile and an obsolete attempt triggered no transcript read. Only GET requests came from the monitor. Two unrelated cards were unchanged.

For **R39**, a separate fixture exercised the handoff code integrated in `59a8805` on two temporary native boards with dispatch disabled. Two concurrent sessions in one Studio process submitted one action. The gateway saw a single POST and created one triage card. A fresh Studio process recovered the task after the confirmation response was discarded. Its ID, assignment, body, title and operation key matched. A changed board, another backend and a forged task ID were rejected. The second board stayed empty. No model request or agent run was made. This checks concurrent sessions within one Studio process and sequential cross-process recovery. Avoid concurrent transfers from separate Studio deployments because the native idempotency lookup precedes the write transaction.

For a repeatable check of the bridge and UI contracts without a provider, run the following suites.

```sh
npm run test -- --run tests/unit/hermesAgentBridge.test.ts tests/unit/kanbanRunMonitor.test.ts tests/unit/kanbanRunMonitorView.test.tsx tests/unit/useLiveSubagentCounts.test.ts
npm run test -- --run tests/unit/hermesGatewayAdapterPersistence.test.ts tests/unit/teamRunPanelScope.test.tsx tests/unit/useOfficeExecApprovalsReconnect.test.ts
npm run test -- --run tests/unit/officeOrganization.test.ts tests/unit/organizationPanel.test.tsx tests/unit/projectBriefing.test.ts tests/unit/profileHealthPanel.test.tsx tests/unit/standupHandoff.test.ts tests/unit/standupHandoffPanel.test.tsx
```

## Browser

The clean archive of `e7abed2` passed **all 29 committed Playwright tests**. One additional temporary check verified unobstructed pointer targets for Studio settings and Kanban at 390 × 844, 440 × 400 and 720 × 400. The combined run passed 30 of 30 checks in 8.3 minutes. Coverage includes preserving the 3D canvas across a roster change and reconnect, keeping reply text out of the speaker stream and recovering the orbit stream after a WebGL interruption.

Playwright used a clean archive, a local development server on loopback, disposable Studio state, one worker and Chromium 156 on Linux with SwiftShader. The browser cases use simulated gateway events. Run them with an isolated state directory and no production credentials as described in the [original validation guide](../fork-consolidation-validation.md).

```sh
HERMES3D_E2E_GATEWAY=1 npm run e2e -- --workers=1 --timeout=80000
```

On `57eb092` the canvas identity checks passed, then a click on Studio settings at 440 × 400 hit the HQ rail. Commit `5e49759` moved the scrollable rail below the toolbar. On `e058a72` the mobile chat fixture looked up a different gateway key and used a WebSocket in place of the HTTP remote presence endpoint. Commit `f377ad9` corrected both fixture boundaries. The first run passed 28 of 29 tests. The corrected remote fixture also needed Studio’s full normalized preference structure. With the fixture connected, the remote Send button extended 22 pixels below a simulated keyboard viewport. Commit `e7abed2` keeps the action row visible while secondary controls can scroll. Both mobile and desktop cases passed on the updated development server. The test still checks the remote agent, drafts, keyboard geometry and explicit submission.

## Renderer measurement

The first benchmark diagnostics identified a blocked Next.js development socket and missing offline font data. The runner now permits the local development socket, serves the licensed Latin fallback data from [fixtures](../../tests/fixtures/office-benchmark-fonts/README.md) and fails on page errors.

The [raw run](benchmark-swiftshader.json) used a clean archive of `374d8be`, `npm run dev`, three idle fixture agents, the Low preset and Chromium 156.0.8078.79 on Linux. For a server on the default port, reproduce it with the following command.

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm run --silent benchmark:office -- --url http://127.0.0.1:3000 --preset low --software
```

After a 10 s warm-up, the 1280 × 720 canvas completed 14 renders in 20.0613 s, averaging **0.698 FPS**. The median interval was 1,443.1 ms. The drawing buffer remained 1280 × 720. This measures completed canvas render submissions on the CPU-based SwiftShader renderer in a development build. A hardware GPU and a production build require their own measurements.

## Local production image

The Linux amd64 image built from a Git archive of `e7abed2` was `sha256:dd793bbcbc78955d591f93501b79d0711c197d51a92f116d73c7004aad2c2b2a`. The workspace supplied its npm CA as a build secret. Only the local build used host networking. The container tests used disposable state. For normal installations see the [portable smoke command](../fork-consolidation-validation.md#production-container-smoke).

```sh
revision=$(git rev-parse e7abed2)
image=hermes3d:final-local-e7abed2e6383
DOCKER_BUILDKIT=1 docker build --network=host --secret "id=npm_ca,src=$NODE_EXTRA_CA_CERTS" --build-arg "HERMES3D_BUILD_ID=$revision" -t "$image" .
bash tests/integration/docker/smoke.sh "$image" "$revision"
```

The VFS storage driver ran out of space copying a container layer during the first smoke. Removing the three temporary builder cache records from this build freed enough space to rerun the smoke on the unchanged image. The runtime dependency install reported zero vulnerabilities. The full build dependency install reported 16 advisories (one low, nine moderate, five high and one critical). The application does not ship the development toolchain. Review that dependency set separately before updating the build environment.

The repeated smoke passed. The image used Node 22.22.1 and ran as UID 1000 without Git or TypeScript. The health endpoint and OCI metadata matched the build, and the packaged project license matched the repository. The public-bind test refused to start without an adapter token. The authorized Studio connection reached the sibling adapter through the WebSocket proxy. Replacing Studio restored shared preferences and the furniture revision. Killing and replacing the adapter preserved the agent, role file, chat and idempotent run receipt. The local completion fixture saw one request across both instances.

Two additional temporary container probes used `--network none`. One checked the stream page, exact Orbital avatar bytes, the provider selection and credential errors on the voice route, denied GitHub owners, and the missing CLI response for an allowed owner. The other started a token-protected standalone adapter with `HERMES_ADAPTER_TEAM_RUNS=1` and a loopback completion fixture. Two parallel specialist calls finished. After a forced adapter restart, the member outcomes were present and replaying the same key created no duplicate call. The committed adapter suite above covers team cancellation, timeout, replay and restart without Docker.

## Environment limits

No paid provider, real GitHub review or comment, personal automation, outbound phone or messaging service, production state, physical phone keyboard, hardware GPU or live OBS broadcast was used. Audio routing uses test nodes. Listen on the intended playback device to confirm placement and level. The stock Docker image needs an authenticated GitHub CLI added separately for live GitHub access. The production container and development browser checks exercise distinct paths.
