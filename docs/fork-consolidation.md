# Hermes3D fork consolidation

The integration starts at `beb76292747b816ef317aa6f9a3992e0014f81d9`. The [package register](fork-consolidation-status.json) tracks implementation and validation independently. See the [validation record](fork-consolidation-validation.md) for observed results. The 25 core packages and four opt-in modules (R18, R20, R22 and R32) are implemented. R19, R29 and R31 remain in the backlog.

The [three follow-up phases](phases/README.md) extend this integration with 18 modules. Their [separate register](phases/status.json) preserves the scope and numbering of the original 32 packages.

The [additional fork selection](phases/departments-and-knowledge.md) covers department lead staffing, shared 2D and 3D room assignments, a Studio knowledge library and mobile rendering. The guide includes the six source revisions, limits and recovery instructions.

## Runtime ownership

| Runtime | System of record | Studio’s role |
| --- | --- | --- |
| Native Hermes Agent | Hermes owns profiles, saved sessions, live contexts, runs, Kanban, cron and profile files. | Translates REST and JSON-RPC, enforces scope, correlates events and presents state. Cron replay receipts record bridge operations. |
| Standalone OpenAI-compatible adapter | The adapter owns its roster, virtual role files, session settings, chat history and run receipts. The configured completion endpoint owns model execution and availability. | Opens the standalone WebSocket connection and displays confirmed adapter state. |
| Custom HTTP, local and Hermes3D-shaped HTTP | The configured runtime supplies state and registry data. The custom provider’s session and active-run maps are process-local. | Presents the provider’s declared capabilities and delegates completion requests. |
| Demo gateway | Test roster, histories and runs live in the demo process. | Provides a demo office. An offline preview remains available when the real runtime is unavailable. |

Studio owns its connection configuration and shared office preferences. The office layout, desks, 2D and 3D views, task board and builder use the roster for presentation. A stored session identifies persisted history. A runtime session identifies live backend scope. A run or admission identifies one request within that scope.

## Install and configure

Use Node 22.22.1 and the committed npm lockfile. Start with `npm ci` and `npm run dev` for local work, or run `npm run build` then `npm run start` for production. The same office supports the [native gateway](hermes-agent-tailscale.md), [standalone adapter](hermes-gateway.md), custom runtimes and demo.

1. Choose a runtime in **Connection settings**. For a managed deployment set `HERMES3D_GATEWAY_URL`, `HERMES3D_GATEWAY_ADAPTER_TYPE` and its matching `HERMES3D_GATEWAY_TOKEN` together. An explicit deployment URL wins over saved Studio configuration. Otherwise the saved valid connection wins over local adapter, demo and legacy URL defaults. Restart Studio after changing deployment variables.
2. Keep the Studio and standalone adapter binds on loopback for local use. An external Studio bind requires `STUDIO_ACCESS_TOKEN`. An external standalone adapter bind requires `HERMES_ADAPTER_TOKEN`. Use the latter in Studio’s upstream credential. Set `UPSTREAM_ALLOWLIST` for production gateway hosts and use `CUSTOM_RUNTIME_ALLOWLIST` if custom runtimes need a distinct allowlist.
3. For remote Studio, follow the [deployment policy](../SECURITY.md). A reverse proxy must preserve the public Host, handle WebSocket upgrades and control forwarded protocol/client headers. Set `TRUSTED_PROXY=1` only with direct Studio ingress limited to the trusted proxy. Use TLS for users outside the host. A Studio browser authenticates through `/studio-login`, independently of the upstream credential.
4. To deploy a container, follow the [production recipe](../README.md#container-deployment). Build with `--build-arg HERMES3D_BUILD_ID="$(git rev-parse HEAD)"` and mount writable Studio storage at `/app/state` for UID 1000. Place a sibling adapter on a private container network with a separate mounted state directory, and use its service name as the upstream hostname. Verify `/api/health` after signing in.

### Native authentication and compatibility

Use a native Hermes Agent build with the ticket endpoints verified at upstream revision `9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132`. The gateway Webapp on loopback, gated Webapp and gated `hermes serve` can serve JSON-RPC. An ungated `hermes serve` cannot mint the required ticket. The office event bus needs a gated listener and independent tickets for publisher and subscriber.

Put the deployment session credential in Studio’s **Token** field and remove previous URL credentials. Studio authenticates to the matching HTTP origin and upgrades using a short-lived single-use WebSocket ticket. On a reverse proxy, preserve Host, the session-token header and offered WebSocket subprotocols. Configure the exact native public URL before reconnecting. Run `npm run doctor -- --profile hermes-agent` with the effective settings to confirm `gateway.ready`.

### Native profile file setup

On the Hermes Agent host, copy the [bundled profile-files plugin](../plugins/hermes3d-profile-files) into the launch profile’s `$HERMES_HOME/plugins/` directory. Add it to the existing enabled plugins in that profile’s Hermes config, restart the listener and reconnect Studio.

```yaml
plugins:
  enabled:
    - hermes3d-profile-files
```

The extension uses authenticated routes and POSIX directory descriptors in the in-process plugin mode. Test the deployment on the native host before relying on workspace writes. It supports `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `TOOLS.md`, `HEARTBEAT.md`, `memories/USER.md` and `memories/MEMORY.md`. The bridge requires independent readback after a write. Native skill enablement uses the chosen profile’s skill configuration. Packaged skill installs, dependency installs, removals and API-key configuration use the native Hermes skill manager.

### State migration and recovery

- Back up Studio state, standalone state and native Hermes data separately before upgrading. Keep `HERMES_STATE_DIR` for Studio and `HERMES_ADAPTER_STATE_DIR` for one standalone writer. The adapter’s outbound completion API key, its inbound gateway token, the Studio sign-in token and the native deploy credential serve different endpoints.
- The standalone store reads its version 1 snapshots and imports the legacy `$HOME/.hermes/hermes3d-history.json` on first use while retaining that file. Back up the legacy file before changing the service account or home. Corrupt snapshots move aside with a `.corrupt-…` suffix. A newer unsupported schema blocks startup so the state can still be opened with a compatible adapter.
- Each standalone snapshot uses an exclusive mode-0600 temporary file, file fsync and atomic rename. On POSIX, the store also syncs the containing directory and syncs parent directories created at startup. The durability guarantee applies to local filesystems and storage that honor fsync. Windows does file fsync and rename and cannot promise directory-entry persistence after power loss. Use one standalone writer per volume. Namespace-local locking alone does not coordinate writers in separate container or host namespaces. After an interrupted model request, reconcile the saved receipt and history before a new send.
- The shared Studio layout store reads existing version 1 snapshots and writes the new schema on change. It performs synchronous revision checks within one Studio process and writes with a synced temporary file and atomic rename. The furniture revision guards layout drafts independently of onboarding updates. Removed desks lose their assignments after the layout write succeeds. Onboarding completion requires a successful save, and switching renderers waits for edits made while an earlier save was in flight. POSIX writes sync the containing directory. The store backs up corrupt state when it first writes a replacement. Multiple processes must not write the same Studio volume. An intentionally empty layout is retained.
- Native Hermes profiles and files remain on the native host. Install the supported profile-files extension for writes as described above. Any local file history, adapter data or Studio preferences have separate storage from native data.

### CI and build identity

The [checks workflow](../.github/workflows/checks.yml) installs the pinned Node version and lockfile, then runs lint, typecheck, unit tests, production build and development startup smoke. It injects the commit SHA as `HERMES3D_BUILD_ID`. The [image workflow](../.github/workflows/docker-publish.yml) uses this repository’s name and publishes by its main, tag or manual triggers. Include `[skip docker]` in the merge commit message to skip container publication for that push to main. Checks still run. Startup reports the build ID and the health endpoint returns the same value after login. A local build without an injected SHA uses the generated Next.js build ID.

## Package decisions and source authors

The 32 packages reference 86 commit URLs and 81 distinct revisions. All 81 donor LICENSE files matched this repository’s MIT license, copyright 2026 Luke The Dev, byte for byte. The author of each donor commit is listed below. The bundled fonts carry their separate SIL Open Font License notices. [Project license](../LICENSE) · [Bundled font notices](../src/app/fonts)

### R01 — Kanban: kantooractiviteit mag native taakstatus niet wijzigen

Classify `kanban-activity` and `office-activity` at ingress. These events drive desk presentation and are excluded from task creation, native Kanban writes and chat run handling even after a real prompt. Keep the controller guard. The adaptation keeps the repository’s launcher and port defaults. Title-based duplicate cleanup is limited to inferred non-Kanban events, so it leaves native IDs distinct.

- James Agents [cf2dded66e](https://github.com/iamlukethedev/Hermes3D/commit/cf2dded66ee86437b0da30c946e079d5d8a6407f)

### R02 — Goedkeuringen correct afhandelen

Resolve approvals on the exact native profile and session, with explicit choices and a backend acknowledgement before clearing pending state. Canonical approvals use prompt identity and generation fencing. Legacy responses use the supported legacy shape. Recover pending requests after reconnect and check cancellation, expiry, replay and late responses against the active request.

- yohannaftali [c35f24917f](https://github.com/yohannaftali/Hermes3D/commit/c35f24917ff3a9ecfe88cefe69677afb04600314)

### R03 — Ontbrekende hook-capability declareren

Declare the existing office conversation hook in the manifest and verify the declaration matches registration in Hermes plugin validation. The publisher now uses its own gated WebSocket ticket. Keep this hook independent of chat and tasks.

- Lime-oss-hash [41cc0497bd](https://github.com/sambai-dev/Hermes3D/commit/41cc0497bd2ad829049c08940f1bbc26aea03705)

### R04 — Echte sessies en bevestigde modelwijzigingen

Adapt the final native session workflow without the intermediate team feature. The bridge distinguishes stored history IDs, runtime sessions and admissions. It scopes list, resume and mutations by native profile. Canonical admission and revisions provide durable correlation and confirmed model changes. Legacy uses its measured dialect and lacks the canonical durable admission receipt.

- Rob Seccareccia [305bb985f3](https://github.com/rjseccareccia/Hermes3D/commit/305bb985f3e3a52b8545e3ea70a60e5404147552)
- Rob Seccareccia [16a9c9f66e](https://github.com/rjseccareccia/Hermes3D/commit/16a9c9f66ecabf7a854bb30c94fcf101e30c4dca)
- Rob Seccareccia [23032aa79b](https://github.com/rjseccareccia/Hermes3D/commit/23032aa79bbf096b9ae607eda169e6aed8e1082f)
- Rob Seccareccia [7ca57dde06](https://github.com/rjseccareccia/Hermes3D/commit/7ca57dde06ea4299572825af45ad7a0333eb3e9d)
- Rob Seccareccia [d6dc4da584](https://github.com/rjseccareccia/Hermes3D/commit/d6dc4da584e2f45da74338fb27dc2adc63a61a48)

### R05 — Modelcatalogus met provideridentiteit

Normalize object and string model catalog entries while retaining explicit provider identity. A slash or colon inside a model ID remains part of that ID. Selection requires an unambiguous provider/model pair and backend-confirmed effective state.

- Steven_Mitchel [d9dd83e4a4](https://github.com/Asumasoftware/Hermes3D/commit/d9dd83e4a4d6cd1174676d0349c7c5b4610c4e64)

### R06 — Workeractiviteit betrouwbaar tonen

Use one bounded native Kanban worker watcher. Keep the donor machine-message filter and relevant presence handling, classify synthetic events as `kanban-activity`, use `office-activity` for equivalent external events and expire inferred activity that stops being confirmed. Capability discovery has a deadline. Arbitrary reconnect defaults and unrelated c4c changes were out of scope.

- Dellanio [147686ef6e](https://github.com/dellanio/Hermes3D/commit/147686ef6e5f645d4bf0cbc6bc63449f051dda36)
- wahyusurya [938c4b1b58](https://github.com/wahyusurya/Hermes3D/commit/938c4b1b586295dd0bfb4e40904fbd817761869c)
- James Agents [c4c0392aa2](https://github.com/iamlukethedev/Hermes3D/commit/c4c0392aa2517556dadbb0b9b95e5ccf2093fbc1)

### R07 — Native taken aanmaken/verwijderen

Create, update and delete native tasks against the detected board through native capabilities, checked responses and stable request keys. A single bridge coalesces concurrent submissions and checks the native board, including archived tasks, for the same operation key before retrying. Independent Studio processes can race against the upstream lookup, which precedes its write transaction. Use one Studio writer per backend for this guarantee. Backend failure surfaces as an error.

- jamesrwatsonx-creator [4f537c345e](https://github.com/jamesrwatsonx-creator/Hermes3D/commit/4f537c345e8a278db9fddaadebc3da3fe534cae7)

### R08 — Profielen en echte profielgebonden cron

Use a profile-scoped, bounded REST client for roster and cron. Verify job ownership against the named list before mutating because the upstream HTTP route can search another profile. Persist native cron add and run deduplication receipts separately from standalone data. Replayed completed receipts return the original result. An uncertain receipt calls for checking native state before attempting another action. The upstream ownership check and mutation are separate calls. An independent native process moving that job between profiles at the same time is outside this guarantee.

- pattaramet [03e66d7b24](https://github.com/pattaramet-tech/Hermes3D/commit/03e66d7b24492486df4005531385d9e9628f9eac)
- pattaramet [708d0fbe3e](https://github.com/pattaramet-tech/Hermes3D/commit/708d0fbe3efcab28ee663c8a085808af1e756d9c)
- pattaramet-tech [4094ba5c55](https://github.com/pattaramet-tech/Hermes3D/commit/4094ba5c55e446a48c4b754ad7ee2cb9dee3b7b7)
- pattaramet [2be2102057](https://github.com/pattaramet-tech/Hermes3D/commit/2be2102057c7990ca16eec9052c6f584b305de02)

### R09 — Productie-Docker en containerverbinding herstellen

Build with a single JavaScript Next configuration and a complete production dependency tree. Bundle licensed fonts, run as the production service account, and support sibling adapter containers with an explicit bind and credential. The default adapter bind remains loopback.

- William Komori [59b64ebabd](https://github.com/WilliamKomori/Hermes3D/commit/59b64ebabd3928e6dcec0b69f9cae9717a8d041e)
- Prakash Poudel [6eeec1c1d3](https://github.com/tokdio/Hermes3D/commit/6eeec1c1d34abcb3b37c408fe2240b760a64931d)

### R10 — Duurzame standalone-adapterstaat

Adapt the Lad snapshot store and SZBLC role prompt/SSE fixes. Persist the standalone roster, role files, selected models, transcripts and run receipts in a version 2 snapshot. Active approvals belong to the upstream run and require acknowledgement. The adapter replays pending prompts to reconnecting clients, releases busy locks after abort and imports legacy aliases without discarding a second conversation. The picker sends the exact provider model ID, and a resend after uncertain acknowledgement reuses its submission identity.

- ladparis [b4c212fa3b](https://github.com/iamlukethedev/Hermes3D/commit/b4c212fa3b901d3926588cf6063d46b66d984eae)
- SZBLC [b2d3f41d42](https://github.com/SZBLC/Hermes3D/commit/b2d3f41d4200bbe8c9959f4c3fd79b0c21b63640)

### R11 — Eenduidige configuratie en WebSocket-routing

Use one effective gateway lookup in settings, proxy and doctor. Deployment URL outranks saved connection settings, which outrank local defaults. Route the gateway upgrade by its exact path, pass other upgrades to Next and apply Studio access once. Select the profile and proxy token corrections from the sources.

- jamesrwatsonx-creator [b102bcebd2](https://github.com/jamesrwatsonx-creator/Hermes3D/commit/b102bcebd2e7c2f3fcc16916ae46249b98bd069f)
- Hermes Agent [e54a47f861](https://github.com/aryaveershermes-jpg/Hermes3D/commit/e54a47f86164aa80ea6858536f80caa99abb3814)
- Hermes Agent [9abfe4e31a](https://github.com/aryaveershermes-jpg/Hermes3D/commit/9abfe4e31a20063f13fe324d2dcde018d6190ebe)
- Anthony Hernandez [398dd2832d](https://github.com/Stony87/Hermes3D/commit/398dd2832d5dffae94094be266ea7dd86b48106f)

### R12 — Login en LAN/proxybeleid

Use one Studio sign-in form and signed, expiring HttpOnly sessions. Require an explicit credential for non-loopback binds, apply HTTP/HTTPS and trusted-proxy settings consistently, check browser mutation origins and mint native WebSocket tickets on the listener’s HTTP origin. The local launcher authenticates its own readiness check. Reuse the donor token handling only where it matches that policy.

- William Komori [5474076e52](https://github.com/WilliamKomori/Hermes3D/commit/5474076e529e446026da23d5a891a9225b2be466)
- wahyusurya [e2bd865e01](https://github.com/wahyusurya/Hermes3D/commit/e2bd865e01f9b1196e88c02db6563f46ddb29ac7)
- wahyusurya [ed5db80641](https://github.com/wahyusurya/Hermes3D/commit/ed5db80641a60ad9c59c5b861ad7bdf1d26a6006)
- Hermes Agent [a3edfbb6fe](https://github.com/kvnloo/Hermes3D/commit/a3edfbb6fe5c588f52146b746e7e8671a0f15aed)
- Muhammad Faza Al Farisi [952664cf77](https://github.com/fazaalfarisi2812-ui/Hermes3D/commit/952664cf77670545c108f94733817ff35f77ba1e)

### R13 — Kanban-invoer en globale sneltoetsen herstellen

Keep the typed draft through refreshes and in-flight saves. Commit edits through the relevant task store, reconcile the returned revision and accept native title normalization after acknowledgement. Preserve description whitespace. Global shortcuts defer to input, textarea, contenteditable and IME composition.

- Onur Sinoplu [59251b6b87](https://github.com/onursi/Hermes3D/commit/59251b6b872933565dc0e1f8c4f540047933f453)
- Onur Sinoplu [9f193d8d2d](https://github.com/onursi/Hermes3D/commit/9f193d8d2d5092ebd97279c6d5d660c871cc2807)
- Onur Sinoplu [00e73b681e](https://github.com/onursi/Hermes3D/commit/00e73b681ed45db2f8efee5d3e190bd898e0b5ff)

### R14 — Rustige mobiele weergave en consistente beweging

Apply delta timing while preserving route speeds and invariants. Choose graphics quality independently of reduced motion. Keep mobile scroll and dialog closing controls available and isolate 3D loading from the rest of the office.

- Hermes Agent [9a43734583](https://github.com/kvnloo/Hermes3D/commit/9a4373458342666f6f5837a536ef8725a86f6391)
- Anthony Hernandez [398dd2832d](https://github.com/Stony87/Hermes3D/commit/398dd2832d5dffae94094be266ea7dd86b48106f)
- Hermes Agent [558803cee7](https://github.com/kvnloo/Hermes3D/commit/558803cee784e3c49435b87d4a73cc4c848844ff)
- Sat [3d96982cd5](https://github.com/satset19/Hermes3D/commit/3d96982cd511d0fcffb8dbbb7e549bd96933280d)

### R15 — 2D-bediening en semantische themakleuren

Add a 2D Kanban desk interaction and route character actions by exact agent ID. Apply the semantic connection palette once. Focus returns to the 2D control after closing the board. The visual check includes multiple occupants with different IDs.

- pantamit-dev [a88cef703e](https://github.com/pantamit-dev/Hermes3D-Office/commit/a88cef703edf3b91e744e4b10b65d7e729de431e)
- Lime-oss-hash [898c25d038](https://github.com/sambai-dev/Hermes3D/commit/898c25d0387157cfc6f2ac1854fe25b0f6a6ff36)

### R16 — Gedeelde kantoorinstellingen bewaren

Persist shared onboarding completion and editable furniture in the existing office layout store. Validate item IDs, schema and limits. Compare revisions and surface conflicts. Preserve the difference between default furniture (`null`) and deliberately removed furniture (`[]`). Browser graphics and renderer preferences remain local.

- wahyusurya [3e06bf9490](https://github.com/wahyusurya/Hermes3D/commit/3e06bf949086d70772665a43c04eede23148262b)
- wahyusurya [6092006241](https://github.com/wahyusurya/Hermes3D/commit/6092006241fdc845ff744ca408aab57045ff5e18)

### R17 — Reproduceerbare checks en zichtbare buildidentiteit

Use the corrected test configuration and include TSX tests. CI provides the build ID from its checkout, real readiness follows successful startup, and locally bundled fonts avoid build-time Google Fonts requests. The image identity comes from the current repository and runs without Git or a dependency installation at startup.

- Hermes Agent [2417023bd3](https://github.com/kvnloo/Hermes3D/commit/2417023bd3d1a0484b5a4527308b31dd502c4ef7)
- Hermes Agent [84f6b5ad63](https://github.com/kvnloo/Hermes3D/commit/84f6b5ad63f3d5216005670dc8156a0b0a57bd4c)
- Hermes Agent [92235c30fb](https://github.com/kvnloo/Hermes3D/commit/92235c30fb38e47e9a27b49865c9ad10dd5f4b4a)
- Hermes Agent [64e57a7ad3](https://github.com/kvnloo/Hermes3D/commit/64e57a7ad30bb3eceaef0f6a7a9124203b199877)
- TechHouse [d477e5eab2](https://github.com/iamlukethedev/Hermes3D/commit/d477e5eab28214615704a33dd76c8d1ca0fa5a40)

### R18 — Thema, avatars en taakdetails als losse opties

Three settings are independent. In **Studio settings → 3D office theme**, choose **Forest lodge** for timber framing, pine trees and warmer lighting. The preference is local to the browser. **Classic** restores the original scene. Both use the same floor plan, walkable areas and furniture data. The alternate house layout and spa room changes in the sources require different routes and remain outside the visual theme.

In the avatar editor, select a preset or the **Orbital robot**. Classic profiles still work in 2D and provide a loading fallback. The editor and 3D office share the same per-agent model preference. Each visible instance owns its cloned materials and releases them on removal. The model loader retains the shared geometry and textures. [Original model and generator](../public/office-assets/models/avatars/README.md)

Open an existing native Kanban card and select **Show native activity**. The client requests a bounded history for that board and task ID, including available comments, run identifiers, events and outcomes. **Reload activity** explicitly refreshes it. Unsupported backends keep their existing card editor. The detail control performs reads only and keeps draft text independent of activity responses.

- Dellanio [47729da014](https://github.com/dellanio/Hermes3D/commit/47729da01463f0855909b9d412d05d51bfdfe611)
- Marius Wladkowski [c59045b46c](https://github.com/mariulab/Hermes3D/commit/c59045b46cb71990f8390df4fb14eca01d63b568)
- Marius Wladkowski [89cf002a4a](https://github.com/mariulab/Hermes3D/commit/89cf002a4a971ca586dc0e12ce5066c9a98aba63)
- Marius Wladkowski [d3ac53248e](https://github.com/mariulab/Hermes3D/commit/d3ac53248e3baf876cf8bfd81d69c408d6baa4bd)
- TechHouse [d477e5eab2](https://github.com/iamlukethedev/Hermes3D/commit/d477e5eab28214615704a33dd76c8d1ca0fa5a40)
- Twisto [b92984e3b7](https://github.com/EuphoriaLux/Hermes3D/commit/b92984e3b7ac72aa86fd9f2ee3a259727a8b981e)
- Twisto [0859570331](https://github.com/EuphoriaLux/Hermes3D/commit/0859570331629db1b9eeaa19634635a2bd62c8ca)
- Twisto [4a30d96204](https://github.com/EuphoriaLux/Hermes3D/commit/4a30d96204d8e341759214e860943cedcaa4a71f)
- Sat [64f443f190](https://github.com/satset19/Hermes3D/commit/64f443f1909bb3be985899be3eb1f43e4365fbed)
- Sat [01976459ec](https://github.com/satset19/Hermes3D/commit/01976459ec60ba1f8948928d830be89833a648d3)

### R19 — Autonomie, Claude en Devin als afzonderlijke adapters

Treat autonomous execution, Claude and Devin as separate opt-in adapters. Each needs its own capability declaration, authorization, persistent run identity, idempotency, actual cancellation and replay-safe approvals. Use isolated provider fixtures to verify all five contracts.

- Rob Seccareccia [8ea1e73e76](https://github.com/rjseccareccia/Hermes3D/commit/8ea1e73e7658016e4b47e2a6e4d394e5a2f061f8)
- BR1ZB3AR [a072e1c7e2](https://github.com/BR1ZB3AR/Hermes3D/commit/a072e1c7e268832e9809c14f2043bb3dfba8f415)
- Imomboy [76eb7aed5b](https://github.com/Imomboy0405/Hermes3D/commit/76eb7aed5b242abcfcfbf5d0d2310f5bdd90d8ee)
- Vinicius Moreira [1d29adc942](https://github.com/iamlukethedev/Hermes3D/commit/1d29adc9424f83e3f55a9844d3086226829843da)
- Vinicius Moreira [189c7ab807](https://github.com/iamlukethedev/Hermes3D/commit/189c7ab807f265e8df9f4fef2c0e16284a6a2d9a)
- Vinicius Moreira [39604ee0d2](https://github.com/iamlukethedev/Hermes3D/commit/39604ee0d2b444909984eacf57d5d9c364c76967)

### R20 — GitHubprojecten gericht filteren

Set `STUDIO_GITHUB_OWNERS=example-org,example-user` on the Studio server and restart it. Omit the variable to use the normal GitHub CLI scope. A blank entry or malformed list blocks GitHub operations until corrected. Names match exactly, ignoring case. Search queries, stand-up activity, pull request details, inline comments and reviews are filtered before use. A repository lookup with automatic rename following disabled checks that the current name still belongs to the configured owner. If the local origin no longer resolves under the allowed name, Studio hides that repository panel and keeps the independent review and author queues available. Existing GitHub permissions apply. The owner filter is independent of task board selection.

- wahyusurya [fbe60f4d6f](https://github.com/wahyusurya/Hermes3D/commit/fbe60f4d6ffdffb99cc3db516abcfcae50a8398f)
- wahyusurya [eabea7ba33](https://github.com/wahyusurya/Hermes3D/commit/eabea7ba330e43b546f3c020af2c234b1b336b60)

### R21 — Native profielbestanden en eerlijke skillbediening

Use exact profile routing, a server-side allowlist, confined workspace file reads and acknowledged readback. The optional profile-files plugin provides safe native writes on supported Linux/POSIX hosts and refuses links outside its regular-file contract. Native skills use real profile-scoped status and mutations. Show unavailable operations as such. Keep shared route selection out of the filename.

- Rachmedian Hutomo [93f72474d4](https://github.com/Castafiorest/Hermes3D/commit/93f72474d41a25f3ed6aafeee2055becd64b451c)
- James Agents [c4c0392aa2](https://github.com/iamlukethedev/Hermes3D/commit/c4c0392aa2517556dadbb0b9b95e5ccf2093fbc1)
- pantamit-dev [a88cef703e](https://github.com/pantamit-dev/Hermes3D-Office/commit/a88cef703edf3b91e744e4b10b65d7e729de431e)

### R22 — Optionele lokale spraakuitvoer

In [Studio audio settings](../README.md#speech-and-booth-audio), voice replies, booth speech and booth sound effects have separate preferences per gateway. New configurations default to silence. An existing ElevenLabs opt-in and its voice and speed are preserved. Local speech uses only voices the browser reports as installed on the device. Missing voices leave the text available without contacting a cloud provider.

Selecting a cloud provider and enabling speech allows text to be sent to that provider. Only newly confirmed live replies can trigger automatic speech. Restoring a saved chat stays silent. Studio checks the relevant preference before synthesis. A preview needs at least one speech switch enabled. Switching off speech or selecting a different provider invalidates outstanding grants in other tabs for that gateway on the same origin. The playback code checks the stored revision before fetching audio. A failed settings save is visible. This browser-side control depends on shared browser storage and does not coordinate separate devices. The server holds the keys. MiniMax supports a region, model, voice, playback speed, timeout and request cancellation. There is no automatic failover between providers.

- Codex [91d6c52d17](https://github.com/onursi/Hermes3D/commit/91d6c52d171d6d40489594f15e7d4cb830c68831)
- octo-patch [a5db4fa507](https://github.com/octo-patch/Hermes3D/commit/a5db4fa50717dba56f5aea041bc695f64bac5d95)
- Ozzy [1dc4d0468b](https://github.com/miftahfauzy/JDIVirtualCo/commit/1dc4d0468b175dd869b58e3c1f2e710583f3c134)

### R23 — Kantoorrenderlus en replay-safe triggerstate

Stabilize trigger state and move clock and agent snapshots outside replayable state updates. Run the combined R01/R23/R24 regression with a working agent and the original looping updater as a control. Include send callbacks in the replay review.

- Low Keng Hong [d6a84817e9](https://github.com/LengzaiLow/Hermes3D/commit/d6a84817e9cb82872c9ab803ed39c7aa1af4c727)

### R24 — Taskboard behoudt identiteit bij ongewijzigde inhoud

Preserve board state object identity when the poll delivers equivalent content and apply real content changes. Select the board-state and controller changes from the donor, with the R01 guard. The five-minute error-masking backoff and incomplete hold timer were out of scope.

- AO [5112aae517](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/5112aae5173b15ec7f7b5e4c549ff3883f92e91d)
- James Agents [cf2dded66e](https://github.com/iamlukethedev/Hermes3D/commit/cf2dded66ee86437b0da30c946e079d5d8a6407f)

### R25 — WebGL-scène behouden bij reconnect en rosterwissel

Keep the original Canvas across gateway and roster changes by removing them from the key. Retain the explicit reset and context restoration path. The Chromium fixture confirmed the same DOM node after the roster changed and the mocked native gateway reconnected.

- AO [238e6b14c4](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/238e6b14c47cde33407acb4ecdbdd50348741ee8)

### R26 — Loginpogingen tellen op werkelijke credentials

An absent cookie on an HTTP request or upgrade does not debit the failed credential limiter. Invalid cookies and wrong submitted credentials share rate limiting. The port retains normal authentication checks.

- AO [886c68cbd0](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/886c68cbd0680641ecfc8d916d7cd817c1780f9c)

### R27 — Live-uitvoer van elders gestarte runs tonen

Route external runs by real runtime identifiers, follow message deltas and preserve active chat when history lags. Canonical replay and admission handling fence the generation and ignore duplicates. Synthetic desk activity cannot take ownership of chat. The donor Mongo and team backend are unnecessary.

- Sat [9b9318bd1c](https://github.com/satset19/Hermes3D/commit/9b9318bd1c42aa20f6cbb1278b67e88d20b61c2f)
- Sat [9b36e36715](https://github.com/satset19/Hermes3D/commit/9b36e36715e61739743a44fde08359d94313bee3)
- Sat [2a10baceba](https://github.com/satset19/Hermes3D/commit/2a10baceba5e1c2e3a69dabb40c6cfbad908ea43)

### R28 — Rechtstreeks gebruikte pakketten expliciet declareren

Declare the already used `postprocessing` and `zustand` versions and update this repository’s lockfile. The donor dashboard and defaults were out of scope.

- chokdi_staging [c289383ae4](https://github.com/dewa1981/Hermes3D/commit/c289383ae4183d4c03c8fa8d302400182eb779a3)

### R29 — Optionele externe MCPinterface

Keep the external MCP interface optional. Verify agent-level authorization, bounded history with a stable message/run cursor, timeout, capabilities and recovery after the cursor window rotates. The personal seeding is outside the module.

- ravelwareFahmi [e2b4cd4012](https://github.com/ravelwareFahmi/Hermes3D/commit/e2b4cd40128f943394da7da32306086fba43ba31)

### R30 — Shell bruikbaar tijdens verbinden; preview eerlijk labelen

Keep the shared office shell and runtime settings accessible while connecting and offline. Label preview visibly, keep the runtime control above the compact event panel, and gate task creation, edit and delete on the negotiated methods. Chromium exercised mobile controls and separate connecting, connected and offline states. Select the donor UX pattern while retaining the current office, builder and renderer assets.

- v0 [c66d8734d8](https://github.com/bbbbini/revelare-labs/commit/c66d8734d89f83dd355214607fda2c9aaa7a1037)
- v0 [cf766db79b](https://github.com/bbbbini/revelare-labs/commit/cf766db79b8d35d9c339d39b7aab614d01475694)
- v0 [4efbb63824](https://github.com/bbbbini/revelare-labs/commit/4efbb638241ef2bbb53944a28aadf7307075f7bc)

### R31 — Optionele CLIadapter met queue, cancellation en duurzame staat

Keep the CLI adapter separate. Require bounded queue and output, a single writer, atomic persistence, restart reconciliation, usage limit backpressure and real abort. The private research automation and preset worker are outside the module.

- bbbbini [5bb4f3af71](https://github.com/bbbbini/revelare-labs/commit/5bb4f3af719e84b68b9bceccf6e31b6b102aebe0)

### R32 — Optionele OBS-/wanddisplaymodus

Use [the camera-only office](office-stream.md) at `/office?stream=1` for an OBS browser source or a wall display. It uses Studio authentication, the saved layout, theme and agent avatars. It omits the interactive controls, conversation bubbles and speech playback. The stream connection skips gateway reconfiguration and settings writes. The local roster uses only `agents.list`. Remote gateway presence reads roster and status without requesting conversation previews. This prevents a native `session.resume` when a display opens. Normal office navigation retains the saved 2D or 3D preference.

The frame clock counts a frame only after the renderer draws to the canvas. A render target pass alone does not count. Space toggles pause. Page suspension and loss of the WebGL context stop the clock. Resume keeps the same canvas, while R explicitly resets it. The optional orbit camera and limits for FPS, pixel ratio and shadows apply to the camera URL. The donor build feed was excluded.

- kevin [c6ceba6fae](https://github.com/kvnloo/Hermes3D/commit/c6ceba6fae9d5d1a3a755e4232c1a22b28efe16a)
- kevin [f4b5ead00e](https://github.com/kvnloo/Hermes3D/commit/f4b5ead00e48a00bdc6e8f1208d7997391ef3001)
