# Integration validation

The observations below identify the source revision tested. Native upstream checks and Studio browser or bridge checks exercise different parts of the connection. The [package register](fork-consolidation-status.json) tracks remaining validation per package.

See [validation for the three follow-up phases](phases/validation.md) for subsequent combined runs.

## December 12 integrated result

The [checks for `b95d9ad252bdd16912f00f786210d502392a2866`](https://github.com/Timminater/Hermes3D/actions/runs/48961804366) passed on Ubuntu with Node 22.22.1. GitHub ran `npm ci --ignore-scripts`, lint (zero errors, nine warnings), typecheck, **1,421 tests in 217 files** including TSX, the production build and the dev-server smoke. The package register covers 25 core packages, four opt-in modules and three deferred modules. All 86 donor links match the original list in order and cover 81 distinct revisions.

The complete 23-case browser run and the subsequent targeted reruns are listed below. On `b95d9ad`, Chromium passed both speech specs and both additional two-tab probes in 1.5 minutes. Switching to on-device speech or turning off replies canceled the outstanding cloud preview in the other tab without another cloud request. The final focused R22 check passed 28 tests in five files.

The local Linux amd64 production image for this revision was `sha256:98cafee44420081cd9f26190ac7f8f8500dff2a338698b2f4cfd78ea2db89fc7`. Four network-isolated HTTP checks passed. Only the opt-in URL served the camera view. The served Orbital GLB matched the source bytes. The speech endpoint rejected unsupported providers and returned a configuration error for either missing API key. With an owner list set, the GitHub endpoint rejected an out-of-scope repository before invoking the CLI. The stock image has no GitHub CLI, so an allowed repository returned `missing-gh`. Use a Studio host with an authenticated `gh` installation to enable the GitHub integration.

The first [container smoke](#production-container-smoke) exhausted the VFS storage driver’s free space while creating a replacement container. After clearing temporary build caches, the same image passed the full smoke. Node 22.22.1 started as a non-root user without Git, a checkout or development TypeScript. The build identifier, license, WebSocket connection to the sibling adapter and protected HTTP configuration matched the fixture. The adapter refused an external bind without a token as expected. A Studio restart retained the empty furniture layout and completed onboarding at revision 1. After SIGKILL and replacement, the standalone adapter restored the saved profile, role file, chat and receipt. Replaying the same submission produced one model request in total. The four isolated HTTP checks also passed on the rerun.

## December 12 optional modules

The [first integrated CI run](https://github.com/Timminater/Hermes3D/actions/runs/48960812563) at `b62b675` passed lint (nine warnings), typecheck, 1,408 tests across 214 files, production build and dev-server smoke. Chromium 156.0.8078.79 on Linux passed all 23 Playwright cases in 5.3 minutes with one worker and `HERMES3D_E2E_GATEWAY=1`. Both Kanban cases ran. Software rendering used SwiftShader. The theme test limits animation callbacks for input responsiveness. The separate renderer measurement ran without that test override.

### Follow-up review

- A renamed or transferred local origin could block other allowed repositories. `d980c9b` omits only the unverified local panel. The follow-up suite passed 24 tests.
- Merely opening history could enqueue an old confirmed reply for speech. Five regressions failed at `b62b675` and passed after `ff21953`. Imported history and legacy output stay silent, and redisplaying a confirmed reply does not speak it twice.
- With saved sessions, a generic roster refresh could request a native session preview. The native bridge may resume that session to retrieve history. `93dd273` uses roster metadata and live events for the camera, with no preview on local or remote gateway paths. The browser fixture now supplies saved Studio history and rejects any local RPC beyond connection and roster retrieval.

In the [review checkpoint](https://github.com/Timminater/Hermes3D/actions/runs/48961351967), `3c830a9` passed 1,418 tests in 216 files and the remaining CI checks. The four mobile, reconnect, onboarding and camera browser cases passed again on `93dd273`. Playwright reported 4/4 in 2.8 minutes. The test wrapper then exited with code 127 because the scratch launcher was edited while in use. The next run used a separate launcher. At `72c7e2d` it exited successfully with five passing cases in 2.6 minutes, including the camera with seeded history, both speech cases and two additional cross-tab probes.

To reproduce the two-tab check, use a disposable Studio state directory and one browser context. Intercept `/api/office/voice/reply` in the browser so that no synthesis request reaches an external service. Set the same gateway in both tabs with ElevenLabs replies enabled and booth speech disabled. In the second tab start a preview and hold its HTTP response. In the first tab disable voice replies. Verify the preview’s abort signal, a disabled preview button and one intercepted request total. Reset the fixture and repeat, selecting the local provider in the first tab instead. Check that the second tab can preview an installed voice and still has only one intercepted HTTP request. The unit test also covers a failed save and an unrelated gateway.

### Scope and acceptance checks

| Module | Evidence | Limits |
| --- | --- | --- |
| R18 · office, avatars and native task activity | Chromium switched from Classic to Forest lodge on the same canvas, used the front desk and furniture editor, restored the theme after reload and switched back. The editor saved the Orbital model and a separate scene check exercised all four animated limbs after the GLB was cached. On `75c51c9` a new native dispatch exposed the same task and run while active and after completion. Both detail reads used the scoped GET endpoint. The end time, summary and nine events matched native state. Both control cards were unchanged. | The full-office avatar selection attempt exceeded the software renderer timeout. The editor persistence check and cached model animation check used separate Chromium fixtures. |
| R20 · GitHub owners | 18 targeted tests covered owner matching, denied actions, malformed configuration, stale UI results and renamed repositories. An authenticated read with `followRenames: false` returned the current repository identity. | A simulated GitHub CLI handled review and comment submissions. No live review or comment was posted. |
| R22 · speech | 55 targeted tests passed. Chromium verified that enabling sound effects alone leaves preview disabled. It restored the selected provider, MiniMax voice ID, speed and three independent switches after reload. The local test exposed both a remote and an installed browser voice. Only the installed voice was selectable and used, with zero cloud requests. | Browser speech and cloud responses used fixtures. No paid speech provider was contacted. |
| R32 · camera | In an isolated Chromium run, a 400 × 320 viewport at DPR 0.75 produced a 300 × 240 canvas. The renderer reported 8.18 FPS under a cap of 12 with SwiftShader. WebGL draw calls reached the screen framebuffer. Space paused and resumed rendering. Forced context loss, restore and gateway reconnect preserved the canvas. R created a new canvas. The fixture recorded no Studio mutations. A separate access check verified the sign-in redirect and cookie. | OBS itself and hardware capture performance were outside the browser run. The measured value depends on the machine and scene. |

To repeat the focused tests from the project root after installing the locked dependencies, run the following. The full suite also covers the combined office and gateway behavior.

```bash
npm run test -- --run tests/unit/agentAvatarGlbInstance.test.ts tests/unit/agentAvatarGlbRig.test.tsx \
  tests/unit/officeTheme.test.ts tests/unit/nativeTaskDetail.test.ts tests/unit/taskBoardView.test.ts \
  tests/unit/githubOwnerAllowlist.test.ts tests/unit/githubImmersiveOwnerRefresh.test.tsx \
  tests/unit/boothVoice.test.ts tests/unit/useVoiceReplyPlayback.test.ts \
  tests/unit/voiceReplyProvider.test.ts tests/unit/voiceReplySettings.test.ts tests/unit/streamOutput.test.ts \
  tests/unit/useFinalizedAssistantReplyListener.test.ts tests/unit/agentFleetHydration.test.ts \
  tests/unit/officePresenceReadOnly.test.ts tests/unit/useStudioSpeechConsent.test.ts
npm run e2e -- --workers=1 --timeout=90000 tests/e2e/connection-settings.spec.ts \
  tests/e2e/office-theme.spec.ts tests/e2e/office-stream.spec.ts
```

## December 12 closeout

### Runtime dependencies

At `39d3ad3`, `npm audit --omit=dev` identified **nine affected production packages**, including two rated critical. `1ab0be3` updates the lockfile and direct pins. A clean `npm ci --ignore-scripts --omit=dev` followed by the same audit reported **zero**. The wider `npm audit` that includes development and build tools still reported 16 affected packages, one critical, five high, nine moderate and one low. Repeating with an empty npm cache reproduced that total. The existing npm cache counted 31 affected packages including transitive dependents. Both reports listed the same 27 distinct advisory URLs across ten packages with direct advisories. The production-only audit still reported zero. To compare on the same lockfile, run `npm audit --omit=dev --json` and `npm audit --json --cache "$(mktemp -d)"` with npm 11.19.1. The table records the production paths reviewed.

| Package | Old → patched | Application path |
| --- | --- | --- |
| Next.js and matching environment loader | 16.1.7 → 16.4.5 | HTTP requests enter the App Router, server component handling and local image optimization. |
| ws | 8.19.0 → 8.23.0 | Used by the Studio gateway, upstream connection and adapters. |
| sharp | 0.34.5 → 0.35.6 | Next.js local image processing on Linux. A production-only install converted a fixture PNG to WebP. |
| postcss | 8.4.31 → 8.5.23 | Repository styles during builds and development. |
| nanoid | 3.3.11 → 3.3.20 | PostCSS uses a constant length for generated names. |
| source-map-js | 1.2.1 → 1.3.0 | CSS source maps during builds and development. |
| cross-spawn | 7.0.6 → 7.1.2 | Installed through Drei and cross-env. Windows process handling, indirect dependency. Studio invokes Node child processes directly. |
| baseline-browser-mapping | 2.10.11 → 2.11.44 | Browser compatibility metadata for Next.js and build tooling. |
| fflate | 0.8.2 → 0.8.4 and 0.6.10 → 0.6.11 | Included with Three tooling and loaders for archive formats. Studio uses GLB and HDR resources. |

The initial dev smoke detected a changed HMR upgrade URL in Next.js. `6c54526` routes `/_next/hmr` only in development. A signed-in Chromium session kept React state through Fast Refresh. The dev smoke rejects an unauthenticated upgrade and a mismatched origin. Production returned 404 on this path.

### Approval and worker checks

- **R02** used two named profiles on native Hermes Agent `9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132`, each with its own local model ID and disposable configuration. At `71391e5`, reconnect replayed each pending prompt on a fresh ticket. Both profiles exercised allow-once, deny, cancellation, native timeout and allow-always. Ten requests settled with six native decision RPCs. Duplicate responses and late clicks sent no extra decisions. A permanent grant in one profile left the other pending. After resetting the sessions, each reused its own saved grant. The test intercepted command execution, with approvals and profile persistence verified separately from execution.
- **R06** used a clean `39d3ad3` archive and the same native revision. In an isolated test board, the native CLI dispatched one worker with a loopback model instructed to complete only its own test card. Studio observed the live submitter, bound executor and matching run through the worker endpoint. A second tab and reconnect saw the same leased activity, then a matching end with a zero lease. The worker exited successfully, two control cards retained their histories and the bridge issued no task mutations. Polling stopped on last disconnect. A replay of the actual events through the presentation reducer and task guard passed alongside the existing regressions.

For the native rerun, use the [disposable integration setup](#disposable-native-integration) and two named profiles. Give each a distinct loopback model ID. Exercise all three approval choices on each profile, cancel one pending prompt, let another time out and retry the settled requests after reconnect. Verify the prompt, session and execution generation on each native decision. For the worker case disable the automatic dispatcher and use `hermes kanban --board default dispatch --max 1 --json` with one eligible scratch task. Keep two ineligible control tasks. Hold the model response until the running task appears, reconnect and then allow the worker to complete its own card. Compare the same run in **Show native activity** before and after the completion, inspect the control histories and check that polling stops when all subscribers disconnect.

### Review outcome

The pre-merge review reproduced two blockers on `39d3ad3`. `c48ca40` keeps a cron reservation if a successful write is followed by a failed readback. A completed one-shot job can be replayed after its native record disappears. `71391e5` resolves the Studio main session within its profile and preserves explicit access to other saved conversations. It prevents the most recent unrelated transcript from becoming the default. Both corrections include regressions. At that checkpoint the main-branch workflow would have published an image on merge. The subsequent [publication control](fork-consolidation.md) permits a reviewed merge without an image push.

## December 11 integration checkpoint

| Check | Result |
| --- | --- |
| Integrated production sources `d97a93aa8da08fde0e12048e7243fa3d7df06a6a` | GitHub CI passed the lockfile install, lint (0 errors, 9 warnings), typecheck, **1,341/1,341 tests in 204/204 files**, production build and dev-server smoke. The native bridge and plugin sources are byte-identical to the live-tested revision `ad2e1d5`. [CI run](https://github.com/Timminater/Hermes3D/actions/runs/48838398422) |
| Clean Node 22.22.1, npm 11.19.1, Linux amd64 | At `b710133a717ca7b0c730dec91c3bd34b4be8e79d`, the local production build generated 32/32 pages and its build ID matched the source SHA. The dev smoke passed sign-in, health, gateway and HMR routing. `npm run test -- --run --maxWorkers=2` passed **1,338/1,338 tests in 203/203 files**, including TSX. The GitHub checks job also passed lockfile install, lint (0 errors, 9 warnings), typecheck, full Vitest, production build and dev-server smoke. [CI run](https://github.com/Timminater/Hermes3D/actions/runs/48835618211) |
| Final Chromium suite | All **20/20 tests passed** in 3.9 minutes on a clean archive of `d97a93a`. One worker ran all 12 spec files with `HERMES3D_E2E_GATEWAY=1`. The real 3D canvas identity case took 46.9 seconds. The added onboarding case exercised two conflicts, explicit local return and confirmed retry. |
| Earlier Chromium checkpoint | All **19/19 tests in 12 spec files** passed with one worker in 3.7 minutes, including both opt-in Kanban cases. The run used the `1e85d90` browser specs, a dedicated loopback Studio, headless system Chromium with SwiftShader, the native WebSocket fixture and a silent local WAV. No cases were skipped. |
| Local Docker image at `8e3516542bdd99e132b3d575aad67376869d7791` | Production build generated 32/32 pages. Node 22.22.1 ran as UID 1000 with production modules, no Git executable, no .git and no TypeScript dev package. Both starts reported the injected SHA, including authenticated health and its response header. The sibling adapter received Studio’s authenticated WebSocket connections before and after restart. |
| Docker volume and replay | A protected write stored empty furniture and completed onboarding at global/furniture revision 1. A stale write returned 409. Both values and revisions survived Studio restart. Killing the standalone adapter with SIGKILL and replacing it on the same volume restored the profile, role file, two chat messages and completed run receipt. Reposting the same submission produced **one upstream request total**. Conflicting reuse was rejected. |
| Generic defaults | At `7b6a9e5`, 21 settings tests and typecheck passed after sharing the generic office title across the defaults and editor. Existing saved titles survive normalization. The mobile screenshot was taken on this revision after using the connection controls. GitHub CI on this production revision passed lint, typecheck, 1,338/1,338 tests, build and dev-server smoke. [CI run](https://github.com/Timminater/Hermes3D/actions/runs/48836410928) |

The full run at `8e35165` found two old assertions for trimming and immediately committing a task title. The corrected tests distinguish a raw draft from a confirmed save, check whitespace through the bridge and validate the other card actions. An initial local Docker smoke exhausted space while creating a container under the VFS storage driver. The measured smoke above used the same built image after freeing temporary build cache. npm reported two moderate, five high and two critical advisories during installation of the pinned production dependencies. Their reachability was not assessed here.

![Mobile 2D office with the runtime offline and connection settings available](images/fork-consolidation-mobile.png)

See the [draft PR](https://github.com/Timminater/Hermes3D/pull/1) for the latest integrated checks.

## Clean baseline and checkpoints

The clean baseline was `beb76292747b816ef317aa6f9a3992e0014f81d9` on Linux with Node 24.22.3, npm 11.19.1, the committed lockfile and Vitest 4.0.18. Use a detached checkout to repeat historical checks.

| Revision | Command or check | Observed result |
| --- | --- | --- |
| `beb7629` | `npm ci --no-audit --no-fund`, `npm run typecheck`, `npm run lint` | Installed 643 packages. Typecheck passed. Lint passed with 9 warnings. |
| `beb7629` | `npm run test -- --run --maxWorkers=3` | 1,222 passed, 2 failed across 184 files. The semantic color guard found raw hue classes. The media symlink fixture was blocked while creating a directory in the real account home. The original include pattern collects only .ts tests. |
| `beb7629` | `npm run build` | Failed fetching Bebas Neue, IBM Plex Mono and IBM Plex Sans from Google Fonts. |
| `8c901a6` | Typecheck, lint, combined office and reconnect commands below | Typecheck passed. Lint passed with 9 warnings. Combined office suite 102 tests in 15 files. Reconnect suite 6 tests in 3 files. |
| `18e1c4a` | `npm run typecheck`, `npm run lint`, `npm run test -- --run --maxWorkers=3` | Typecheck passed. Lint passed with 9 warnings. 1,252 passed, 1 failed across 189 files. The remaining media failure passed in a diagnostic run with a temporary home. The semantic color guard and collected avatar .tsx test passed. |
| `18e1c4a` | Production image build using Node 22.22.1 slim | Built Next 16.1.7 with local fonts and generated 31/31 pages. A later image with the ownership fix in `a242670` passed the container smoke below while carrying `18e1c4a` as its injected build ID. |
| `cd69732` | `npm run e2e -- --workers=1 tests/e2e/studio-login.spec.ts` | Chromium login regression passed. The mobile browser fixture separately rejected a wrong credential and reached authenticated health with an HttpOnly session. |
| `5090718` | `npm run test -- --run tests/unit/hermesNativeOfficeOperations.test.ts tests/unit/hermesAgentBridge.test.ts tests/unit/taskBoardController.test.ts` | 59 tests passed in 3 files. |
| `c96a92c` | `npm run typecheck` and `npm run test -- --run --maxWorkers=3` | Typecheck passed. 1,299 passed, 1 failed across 196 files. Media fixture passed after isolating its home. Standalone provider selection still failed its runtime test. |
| `2e61ff9` | Native auth, proxy and state command below, typecheck and lint | 165 tests passed across 12 files. Typecheck and lint passed. Live socket and plugin results are below. |
| `bedd9cc` | `npm run typecheck` and `npm run test -- --run --maxWorkers=3` | Typecheck passed. All 1,332 tests passed in 201 files. This checkpoint includes standalone provider selection, migration, model confirmation and retry fixes. |

```bash
# Combined office state and native write guards at 8c901a6
npm run test -- --run --maxWorkers=3 \
  tests/unit/kanbanTelemetryNativeWrites.test.ts tests/unit/taskBoardController.test.ts \
  tests/unit/taskBoardView.test.ts tests/unit/taskGatewayClient.test.ts \
  tests/unit/hermesAgentKanban.test.ts tests/unit/officeTriggerRenderLoop.test.ts \
  tests/unit/officeTriggerStateIdentity.test.ts tests/unit/officeEventTriggers.test.ts \
  tests/unit/gameLoopTiming.test.ts tests/unit/pixelOfficeInputs.test.ts \
  tests/unit/pixelOfficeSim.test.ts tests/unit/officeRenderMode.test.ts \
  tests/unit/colorSemantics.test.ts tests/unit/colorSemanticsGuard.test.ts \
  tests/unit/runtimeAgentEventWorkflow.test.ts
npm run test -- --run --maxWorkers=2 tests/unit/gatewayBrowserClient.test.ts \
  tests/unit/gatewayClient.reconnect-recovery.test.ts tests/unit/agentFleetHydration.test.ts

# Verify TSX collection at 18e1c4a or later
npm run test -- list tests/unit/agentAvatarCreatorModal.test.tsx --filesOnly --maxWorkers 3

# Native auth and office regressions at 2e61ff9
npm run test -- --run tests/unit/hermesAgentBridge.test.ts \
  tests/unit/officeSpeechSubscriber.test.ts tests/unit/hermesNativeCapabilityDeadline.test.ts \
  tests/unit/gatewayProxy.test.ts tests/unit/hermes3doctor.test.ts \
  tests/unit/upstreamUrlDiagnostics.test.ts tests/unit/hermesNativeOfficeOperations.test.ts \
  tests/unit/officeTriggerRenderLoop.test.ts tests/unit/officeTriggerStateIdentity.test.ts \
  tests/unit/kanbanTelemetryNativeWrites.test.ts tests/unit/taskBoardController.test.ts \
  tests/unit/gatewayRuntimeEventHandler.agent.test.ts
```

The combined office suite reproduced the old render loop as a control and passed the corrected busy-agent, replay and native-write regressions. A loopback-gateway mobile Chromium fixture opened and closed the 2D Kanban board, restored focus and persisted 3D selection. At that checkpoint both repository pixel-office browser tests failed visibility assertions, and the 3D mock stopped before demonstrating continuity through a roster change. An earlier retry passed the invalid-route redirect while the connection-settings voice test failed. Later Chromium coverage is recorded below.

Plugin catalog validation with the pinned Hermes CLI confirmed the office hook capability matches actual registration and the catalog reported the plugin ready for host isolation. Runtime tests used the in-process plugin mode. A separate run through actual Hermes discovery at `2e61ff9` enabled the plugin and registered three hooks. The catalog emits an existing warning for its private active-profile lookup import. Repeat with `hermes plugins validate ./plugins/hermes3d-office-bridge --json` from the repository root.

## Live native Hermes Agent evidence

The upstream check used unmodified NousResearch/hermes-agent commit `9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132`, Linux x86_64, CPython 3.14.10 and the locked `web` extra. Every service used disposable homes, unprivileged loopback listeners and synthetic authentication. Model turns used a deterministic local OpenAI-compatible test endpoint. The no-agent cron job printed a fixed marker locally. There were no real provider requests or external deliveries.

| Area | Observed result |
| --- | --- |
| Session and model contracts | Legacy uses distinct stored/runtime IDs and the older create contract. Canonical direct and relayed gateways advertise durable admission and replay, support revision/generation and profile-scoped resumes, and exclude zero-message sessions from their stored picker. Native fixture restored two isolated sessions after gateway restart and rejected wrong-profile resumes. A local fixture accepted an alternate qualified model, read it back and preserved the effective selection across reset and restart. An earlier credential-free probe returned an empty provider catalog and rejected an invalid model. |
| Native approvals and reset | Native turns returned real decision receipts for allow-once, allow-always and deny in disposable probes. A follow-up in the same profile did not park another prompt after allow-always. Deny was confirmed separately in a fresh profile. A separate integrated bridge check delivered a pending approval from the correct session, recovered it on reconnect, acknowledged allow-once and received the final output. Bridge reset reconnected to the empty reset transcript. Provider-independent tests exercise policy, timeout, cancellation and late events. |
| Native cron at `5090718` | The integrated bridge refused cross-profile update, run and remove, produced one actual no-agent output with zero tokens, and replayed the same add and run receipt after restarting the bridge process. Readback showed one run and no output in the sibling profile. The upstream REST API had previously fallen back to another profile when a supplied ID was absent in the addressed profile. The integrated bridge now verifies ownership explicitly. |
| Native profile files | The bundled extension handled authenticated write/readback in two named profiles, including creating a missing nested regular file. It refused unsupported names, invalid or oversized content and linked paths. Sentinels and an untouched profile stayed unchanged. Earlier upstream generic SOUL routes followed links and are unsuitable for confined writes. |
| Native skill prompt | With two named profiles and a deterministic loopback provider, the bridge toggled a target skill and reset its session before a fresh turn. Captured requests showed the target skill and description omitted after disabling; the control profile still contained its own skill description. The test did not invoke skill tools or remove content already present in an existing transcript. |
| Native socket authentication at `2e61ff9` | The committed RPC client and Hermes3Doctor reached `gateway.ready` on loopback Webapp, gated Webapp and gated `serve`. A nominally valid token could not mint a ticket on ungated `serve`, the expected compatibility boundary. Missing/wrong credentials were rejected. Ticket reuse failed and chat tickets were refused on event channels. The committed Python publisher and Node subscriber passed a frame on both gated modes. |

### Ticketed integration at `ad2e1d5d9a17f464b11777a221a3794c6aab7252`

The live test used an unmodified `git archive` of Hermes3D with Node 24.22.3, the same native revision, two named profiles and a deterministic loopback model. The real canonical Webapp issued distinct one-use subprotocol tickets for independent bridge connections. The wire observer confirmed the deployment credential was sent in the ticket POST header, refused with the wrong credential and absent from upgrade URLs. The new connection restored the exact parked native approval and settled allow-once, then received the final chat response. The terminal fixture was deliberately blocked; the result establishes approval settlement and message recovery.

The same ticketed bridge checked profile inventories, exact file write/readback and unchanged sibling data. The confined plugin rejected a linked path. Disabling a named-profile skill preserved sibling eligibility. The real backend confirmed a scoped alternate model, the captured model request used it, and chat appeared in native history. Scoped cron add/list/update/remove, wrong-profile run refusal and one local no-agent execution under repeated operation keys passed. A separate clean Kanban-only run produced one scoped triage ID under concurrent identical create keys, confirmed update and deletion in the archived-inclusive view, and sent zero model requests.

### Office browser and storage checkpoints

A Chromium run with a loopback mocked native gateway observed the same original 3D canvas DOM element after a roster grew from one agent to two, while reconnecting and after reconnect. The mobile browser case navigated the office, settings and the Kanban desk while connecting and offline, with raw draft entry, saving on blur, focus restoration and capability gating. Both 2D pixel specs, the offline settings route and fleet/header scenarios passed in the same 12-case run. The voice setting case initially failed its post-reload selector, then passed after fixture synchronization in isolation. The browser regression cases and fixture updates are in `8e35165`. The builder browser probe also verified edit, undo, redo and a save/publish request after the lifecycle fix in `9cd7184`.

The Kanban draft fixtures exercise an older acknowledgement and readback after newer typing, and preserving an unsaved description on failure. Shared layout fixtures exercise a deliberately empty layout, storage migration, request bounds and two tabs with an intervening onboarding save. The stale furniture save returned 409 and left desk assignments intact; the confirmed save then cleared the removed desk assignment. The furniture compare-and-save and deferred cleanup are in `ad2e1d5`.

### Shared office conflict in Chromium

Two same-origin tabs used the actual preferences and Studio settings endpoints on an isolated `b710133` checkout. Tab A had the real 3D editor and used the demo gateway. Tab B wrote to the preferences endpoint. A stale onboarding submission supplied revision 7 and received 409 with the newer desk position at revision 8. After B moved that desk again, a reset from A at furniture revision 8 received 409 at revision 9. Both the desk and its assignment survived. Choosing **Use saved layout** resolved the conflict without a write. The subsequent reset at revision 9 succeeded at revision 10, then the removed desk assignment was cleared.

At `e00c74a` an independent Chromium check found that an old autosave could briefly write an earlier desk position after receiving a newer furniture revision from an onboarding conflict. `d97a93a` checks the current furniture both when scheduling and when firing a deferred save. The real two-tab retry then returned 409, kept the dialog usable, and returned 200 on the retry. The desk stayed at the other tab’s new position and the request log contained no unsolicited furniture write. The same browser run placed a chair and held two genuine server responses during a request to switch to 2D. Further rotations produced three confirmed writes at 0°, 15° and 30° (revisions 10 through 12). The renderer switched after 30° had been persisted and the existing desk assignment remained intact.

### External turns and worker activity

At `ad2e1d5` a second ticketed canonical JSON-RPC client started two independent turns against the same disposable Hermes server. Studio had attached to the first session and received a nonempty live delta and its final with the same run and session IDs. The other session completed without adding a chat message to that conversation. The native office plugin emitted its scoped speech preview and `office-activity` start/end over the gated event bus. The collector counted two local model requests and no tool calls. The real worker endpoint and Studio watcher also produced the expected scoped `kanban-activity` start and end from a seeded active-worker record. The test disabled dispatch. It exercised the watcher and lease without executing a worker process.

## Repeat on a clean integrated checkout

### Build and browser

```bash
npm ci --ignore-scripts
npm run lint
npm run typecheck
npm run test -- --run --maxWorkers=3
HERMES3D_BUILD_ID="$(git rev-parse HEAD)" npm run build
npm run smoke:dev-server
npx playwright install chromium
HERMES3D_E2E_GATEWAY=1 npm run e2e -- --workers=1 --timeout=90000
```

The final browser run used a Playwright-managed loopback Studio with its own writable state, one Chromium worker, an 80-second test timeout, a 12-second assertion timeout and the Chromium flag `--enable-unsafe-swiftshader` for software rendering. The opt-in Kanban cases exercised the local shared store and explicit save/readback. The dedicated native fixture exercised the gateway path.

For manual 3D verification use an isolated gateway with two agents and keep the original canvas element in the browser inspector. Disconnect and reconnect, then make the backend report a new roster and wait for that roster to appear. The canvas should remain the same element. Exercise explicit camera reset and WebGL loss recovery separately. On a narrow touch viewport check navigation, graphics/reduced-motion controls, full task dialog access, 2D desk focus restoration and exact selection for agents with similar names. Check offline preview labels and backend action gating during disconnect.

For storage regressions, use the repository fixtures:

```bash
npm run test -- --run tests/unit/hermesGatewayAdapterPersistence.test.ts \
  tests/unit/officeWorkspacePreferencesRoute.test.ts \
  tests/unit/taskBoardTextDrafts.test.ts tests/unit/officeShortcuts.test.ts
```

The standalone fixture covers migration, concurrent acknowledged writes, abrupt process exit, corrupt-state quarantine, another writer, malformed or fragmented streams, approval acknowledgement and cancellation. The workspace fixture covers a deliberately empty layout, outdated revisions and old/corrupt layout data. These tests are separate from physical power-loss guarantees and cross-host volume behavior.

### Disposable native integration

1. Install the pinned upstream from a fresh checkout. For its headless test dependencies run `uv python install 3.14` and `uv sync --locked --extra web --no-dev --no-install-project --python 3.14`. Use a fresh `HERMES_HOME`, an independent Studio `HERMES_STATE_DIR`, two scratch native profiles and a throwaway deployment token. Configure the model to point to a local fixture or local model you control.
2. Follow the [native setup](hermes-agent-tailscale.md) to start the real gateway and configure `HERMES3D_GATEWAY_ADAPTER_TYPE=hermes-agent`, the loopback gateway URL and its token. Run `npm run doctor -- --profile hermes-agent` before starting Studio. For canonical relay testing, keep the real foreground owner running and start `hermes serve --host 127.0.0.1 --port 49191 --skip-build` with that same scratch home and the configured public URL. Use a separate home and explicitly set `dashboard.sessions: legacy` for the older RPC dialect. The [native compatibility table](hermes-agent-tailscale.md#choose-a-native-listener) describes which listeners can mint tickets.
3. Create and send distinct messages as both profiles. Reload, resume each from the saved picker, and confirm the other profile’s history and model selection remain independent. Choose a qualified local model with a slash or colon in its name, exercise a rejected update, then confirm the last acknowledged selection. For a real approval use a harmless fixture tool requiring approval and try allow once, allow always and deny. Disconnect while a request is pending, then verify replay and cancellation do not apply an old decision to the next request.
4. Create two native Kanban tasks with the same title, close and reopen the board, then verify each native ID. Interrupt a write response and use the same request identity where the client supports it. Reconcile against native state before a new attempt when the result remains uncertain. Start an external worker and reconnect during output; check chat history and native task status independently.
5. On one profile create a disabled cron job and confirm it is scoped to the owner. For execution use a paused, native no-agent job whose only action is printing a static marker. Trigger it through Studio, verify the marker readback in the owning profile and keep cleanup on that profile. Confirm the sibling cannot update, run or delete it.
6. Install the [profile-files extension](fork-consolidation.md#native-profile-file-setup). Save an allowed file as one profile, reopen it and confirm the other profile stayed independent. Toggle a fixture skill, start a fresh turn and examine the local model request to verify its prompt selection. Shut down the exact scratch listeners you started.

### Production container smoke

```bash
revision="$(git rev-parse HEAD)"
docker build --build-arg HERMES3D_BUILD_ID="$revision" -t hermes3d:smoke .
bash tests/integration/docker/smoke.sh hermes3d:smoke "$revision"
```

The [Docker smoke script](../tests/integration/docker/smoke.sh) uses the repo’s installed Node dependencies, fresh labeled volumes, ephemeral test credentials and a private bridge network with a local synthetic model and a sibling standalone adapter. It checks the project license in the runtime image, verifies acknowledgements and readback after restarts, then removes the test resources. The [production recipe](../README.md#container-deployment) describes the corresponding installation. Publish Studio only on host loopback. Provision unique test tokens for Studio and its upstream and allow only the sibling hostname. If using a private package registry certificate, pass it through the optional BuildKit `npm_ca` secret mount. After a successful local browser login, inspect `/api/health` for the expected `buildId` and `X-Hermes3D-Build` header. Verify the browser’s gateway WebSocket reaches the sibling. An unconfigured external adapter bind should refuse startup.

Change a saved Studio preference, restart with the same volume and make a fresh login. Confirm the preference and build ID persist. Separately run the standalone process with `HERMES_ADAPTER_STATE_DIR=/app/state/standalone` on its own volume and confirm its roster, role file, history and model selection after restart. A test of Studio volume persistence does not establish standalone data persistence.

The ownership-adjusted checkpoint image started as UID 1000, had no runtime Git or TypeScript dev package, rejected an external adapter bind without a token and passed the sibling WebSocket, build ID and Studio volume assertions across restart. The dependency installation in the checkpoint build reported 9 npm advisories for production and 25 for the full build dependency tree. Those logs did not establish reachability or whether the advisories were new.
