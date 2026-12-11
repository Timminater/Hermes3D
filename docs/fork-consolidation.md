# Hermes3D fork consolidation

The integration branch starts at `beb76292747b816ef317aa6f9a3992e0014f81d9`. Each source below was retrieved as a commit patch and checked against its full SHA. The JSON register records implementation and validation independently.

## Data ownership

| Connection | Agents and profiles | Sessions and runs | Tasks, files and storage |
| --- | --- | --- | --- |
| Native Hermes Agent | The configured Hermes host owns the profile roster and identities. Studio bridges calls to that host. | Hermes owns stored transcripts and runtime sessions. Studio correlates their identifiers with gateway events. | The backend owns native tasks, cron and profile files. Office activity is presentation data. |
| Bundled OpenAI-compatible adapter | The adapter maintains its own roster. The configured HTTP endpoint supplies models and completions. | The adapter tracks conversations and outstanding requests. | Adapter state lives with the adapter process. Its files and history have a separate namespace from native profiles. |
| Custom HTTP, local and Hermes3D-shaped HTTP profiles | The configured runtime supplies state and registry data. | The custom provider keeps its session map and active-run map in memory and delegates completions to its endpoint. | Operators must consult the provider's actual capabilities for backend mutations. |
| Demo gateway | The fixture owns the demo roster. | Demo histories and run handles are process-local. | Demo state and an offline visual preview are for exploring the office. |

Studio stores connection settings separately. The scene, Kanban presentation and builder can share a roster while retaining their own view state. A saved session identifies persisted history. A runtime session identifies a live backend context. A run identifies an individual operation within that context.

## Package decisions and source authors

### R01 — Kanban: kantooractiviteit mag native taakstatus niet wijzigen

- James Agents [cf2dded66e](https://github.com/iamlukethedev/Hermes3D/commit/cf2dded66ee86437b0da30c946e079d5d8a6407f)

### R02 — Goedkeuringen correct afhandelen

- yohannaftali [c35f24917f](https://github.com/yohannaftali/Hermes3D/commit/c35f24917ff3a9ecfe88cefe69677afb04600314)

### R03 — Ontbrekende hook-capability declareren

- Lime-oss-hash [41cc0497bd](https://github.com/sambai-dev/Hermes3D/commit/41cc0497bd2ad829049c08940f1bbc26aea03705)

### R04 — Echte sessies en bevestigde modelwijzigingen

- Rob Seccareccia [305bb985f3](https://github.com/rjseccareccia/Hermes3D/commit/305bb985f3e3a52b8545e3ea70a60e5404147552)
- Rob Seccareccia [16a9c9f66e](https://github.com/rjseccareccia/Hermes3D/commit/16a9c9f66ecabf7a854bb30c94fcf101e30c4dca)
- Rob Seccareccia [23032aa79b](https://github.com/rjseccareccia/Hermes3D/commit/23032aa79bbf096b9ae607eda169e6aed8e1082f)
- Rob Seccareccia [7ca57dde06](https://github.com/rjseccareccia/Hermes3D/commit/7ca57dde06ea4299572825af45ad7a0333eb3e9d)
- Rob Seccareccia [d6dc4da584](https://github.com/rjseccareccia/Hermes3D/commit/d6dc4da584e2f45da74338fb27dc2adc63a61a48)

### R05 — Modelcatalogus met provideridentiteit

- Steven_Mitchel [d9dd83e4a4](https://github.com/Asumasoftware/Hermes3D/commit/d9dd83e4a4d6cd1174676d0349c7c5b4610c4e64)

### R06 — Workeractiviteit betrouwbaar tonen

- Dellanio [147686ef6e](https://github.com/dellanio/Hermes3D/commit/147686ef6e5f645d4bf0cbc6bc63449f051dda36)
- wahyusurya [938c4b1b58](https://github.com/wahyusurya/Hermes3D/commit/938c4b1b586295dd0bfb4e40904fbd817761869c)
- James Agents [c4c0392aa2](https://github.com/iamlukethedev/Hermes3D/commit/c4c0392aa2517556dadbb0b9b95e5ccf2093fbc1)

### R07 — Native taken aanmaken/verwijderen

- jamesrwatsonx-creator [4f537c345e](https://github.com/jamesrwatsonx-creator/Hermes3D/commit/4f537c345e8a278db9fddaadebc3da3fe534cae7)

### R08 — Profielen en echte profielgebonden cron

- pattaramet [03e66d7b24](https://github.com/pattaramet-tech/Hermes3D/commit/03e66d7b24492486df4005531385d9e9628f9eac)
- pattaramet [708d0fbe3e](https://github.com/pattaramet-tech/Hermes3D/commit/708d0fbe3efcab28ee663c8a085808af1e756d9c)
- pattaramet-tech [4094ba5c55](https://github.com/pattaramet-tech/Hermes3D/commit/4094ba5c55e446a48c4b754ad7ee2cb9dee3b7b7)
- pattaramet [2be2102057](https://github.com/pattaramet-tech/Hermes3D/commit/2be2102057c7990ca16eec9052c6f584b305de02)

### R09 — Productie-Docker en containerverbinding herstellen

- William Komori [59b64ebabd](https://github.com/WilliamKomori/Hermes3D/commit/59b64ebabd3928e6dcec0b69f9cae9717a8d041e)
- Prakash Poudel [6eeec1c1d3](https://github.com/tokdio/Hermes3D/commit/6eeec1c1d34abcb3b37c408fe2240b760a64931d)

### R10 — Duurzame standalone-adapterstaat

- ladparis [b4c212fa3b](https://github.com/iamlukethedev/Hermes3D/commit/b4c212fa3b901d3926588cf6063d46b66d984eae)
- SZBLC [b2d3f41d42](https://github.com/SZBLC/Hermes3D/commit/b2d3f41d4200bbe8c9959f4c3fd79b0c21b63640)

### R11 — Eenduidige configuratie en WebSocket-routing

- jamesrwatsonx-creator [b102bcebd2](https://github.com/jamesrwatsonx-creator/Hermes3D/commit/b102bcebd2e7c2f3fcc16916ae46249b98bd069f)
- Hermes Agent [e54a47f861](https://github.com/aryaveershermes-jpg/Hermes3D/commit/e54a47f86164aa80ea6858536f80caa99abb3814)
- Hermes Agent [9abfe4e31a](https://github.com/aryaveershermes-jpg/Hermes3D/commit/9abfe4e31a20063f13fe324d2dcde018d6190ebe)
- Anthony Hernandez [398dd2832d](https://github.com/Stony87/Hermes3D/commit/398dd2832d5dffae94094be266ea7dd86b48106f)

### R12 — Login en LAN/proxybeleid

- William Komori [5474076e52](https://github.com/WilliamKomori/Hermes3D/commit/5474076e529e446026da23d5a891a9225b2be466)
- wahyusurya [e2bd865e01](https://github.com/wahyusurya/Hermes3D/commit/e2bd865e01f9b1196e88c02db6563f46ddb29ac7)
- wahyusurya [ed5db80641](https://github.com/wahyusurya/Hermes3D/commit/ed5db80641a60ad9c59c5b861ad7bdf1d26a6006)
- Hermes Agent [a3edfbb6fe](https://github.com/kvnloo/Hermes3D/commit/a3edfbb6fe5c588f52146b746e7e8671a0f15aed)
- Muhammad Faza Al Farisi [952664cf77](https://github.com/fazaalfarisi2812-ui/Hermes3D/commit/952664cf77670545c108f94733817ff35f77ba1e)

### R13 — Kanban-invoer en globale sneltoetsen herstellen

- Onur Sinoplu [59251b6b87](https://github.com/onursi/Hermes3D/commit/59251b6b872933565dc0e1f8c4f540047933f453)
- Onur Sinoplu [9f193d8d2d](https://github.com/onursi/Hermes3D/commit/9f193d8d2d5092ebd97279c6d5d660c871cc2807)
- Onur Sinoplu [00e73b681e](https://github.com/onursi/Hermes3D/commit/00e73b681ed45db2f8efee5d3e190bd898e0b5ff)

### R14 — Rustige mobiele weergave en consistente beweging

- Hermes Agent [9a43734583](https://github.com/kvnloo/Hermes3D/commit/9a4373458342666f6f5837a536ef8725a86f6391)
- Anthony Hernandez [398dd2832d](https://github.com/Stony87/Hermes3D/commit/398dd2832d5dffae94094be266ea7dd86b48106f)
- Hermes Agent [558803cee7](https://github.com/kvnloo/Hermes3D/commit/558803cee784e3c49435b87d4a73cc4c848844ff)
- Sat [3d96982cd5](https://github.com/satset19/Hermes3D/commit/3d96982cd511d0fcffb8dbbb7e549bd96933280d)

### R15 — 2D-bediening en semantische themakleuren

- pantamit-dev [a88cef703e](https://github.com/pantamit-dev/Hermes3D-Office/commit/a88cef703edf3b91e744e4b10b65d7e729de431e)
- Lime-oss-hash [898c25d038](https://github.com/sambai-dev/Hermes3D/commit/898c25d0387157cfc6f2ac1854fe25b0f6a6ff36)

### R16 — Gedeelde kantoorinstellingen bewaren

- wahyusurya [3e06bf9490](https://github.com/wahyusurya/Hermes3D/commit/3e06bf949086d70772665a43c04eede23148262b)
- wahyusurya [6092006241](https://github.com/wahyusurya/Hermes3D/commit/6092006241fdc845ff744ca408aab57045ff5e18)

### R17 — Reproduceerbare checks en zichtbare buildidentiteit

- Hermes Agent [2417023bd3](https://github.com/kvnloo/Hermes3D/commit/2417023bd3d1a0484b5a4527308b31dd502c4ef7)
- Hermes Agent [84f6b5ad63](https://github.com/kvnloo/Hermes3D/commit/84f6b5ad63f3d5216005670dc8156a0b0a57bd4c)
- Hermes Agent [92235c30fb](https://github.com/kvnloo/Hermes3D/commit/92235c30fb38e47e9a27b49865c9ad10dd5f4b4a)
- Hermes Agent [64e57a7ad3](https://github.com/kvnloo/Hermes3D/commit/64e57a7ad30bb3eceaef0f6a7a9124203b199877)
- TechHouse [d477e5eab2](https://github.com/iamlukethedev/Hermes3D/commit/d477e5eab28214615704a33dd76c8d1ca0fa5a40)

### R18 — Thema, avatars en taakdetails als losse opties

Ship theme, avatars and task details separately. Verify disposal of cloned materials, default appearance and task identity before enabling any option.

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

Keep each provider behind independent capabilities. Require persistent run identity, authenticated cancellation and replay-safe approvals in provider fixture tests.

- Rob Seccareccia [8ea1e73e76](https://github.com/rjseccareccia/Hermes3D/commit/8ea1e73e7658016e4b47e2a6e4d394e5a2f061f8)
- BR1ZB3AR [a072e1c7e2](https://github.com/BR1ZB3AR/Hermes3D/commit/a072e1c7e268832e9809c14f2043bb3dfba8f415)
- Imomboy [76eb7aed5b](https://github.com/Imomboy0405/Hermes3D/commit/76eb7aed5b242abcfcfbf5d0d2310f5bdd90d8ee)
- Vinicius Moreira [1d29adc942](https://github.com/iamlukethedev/Hermes3D/commit/1d29adc9424f83e3f55a9844d3086226829843da)
- Vinicius Moreira [189c7ab807](https://github.com/iamlukethedev/Hermes3D/commit/189c7ab807f265e8df9f4fef2c0e16284a6a2d9a)
- Vinicius Moreira [39604ee0d2](https://github.com/iamlukethedev/Hermes3D/commit/39604ee0d2b444909984eacf57d5d9c364c76967)

### R20 — GitHubprojecten gericht filteren

Apply owner filtering before listing, reading or acting on a project. Verify denied owners cannot trigger reviews and permitted owners still require upstream permission.

- wahyusurya [fbe60f4d6f](https://github.com/wahyusurya/Hermes3D/commit/fbe60f4d6ffdffb99cc3db516abcfcae50a8398f)
- wahyusurya [eabea7ba33](https://github.com/wahyusurya/Hermes3D/commit/eabea7ba330e43b546f3c020af2c234b1b336b60)

### R21 — Native profielbestanden en eerlijke skillbediening

- Rachmedian Hutomo [93f72474d4](https://github.com/Castafiorest/Hermes3D/commit/93f72474d41a25f3ed6aafeee2055becd64b451c)
- James Agents [c4c0392aa2](https://github.com/iamlukethedev/Hermes3D/commit/c4c0392aa2517556dadbb0b9b95e5ccf2093fbc1)
- pantamit-dev [a88cef703e](https://github.com/pantamit-dev/Hermes3D-Office/commit/a88cef703edf3b91e744e4b10b65d7e729de431e)

### R22 — Optionele lokale spraakuitvoer

Keep speech opt-in and separate from sound effects. Verify disabled speech makes zero requests, cancellation stops playback and cloud fallback requires explicit consent.

- Codex [91d6c52d17](https://github.com/onursi/Hermes3D/commit/91d6c52d171d6d40489594f15e7d4cb830c68831)
- octo-patch [a5db4fa507](https://github.com/octo-patch/Hermes3D/commit/a5db4fa50717dba56f5aea041bc695f64bac5d95)
- Ozzy [1dc4d0468b](https://github.com/miftahfauzy/JDIVirtualCo/commit/1dc4d0468b175dd869b58e3c1f2e710583f3c134)

### R23 — Kantoorrenderlus en replay-safe triggerstate

- Low Keng Hong [d6a84817e9](https://github.com/LengzaiLow/Hermes3D/commit/d6a84817e9cb82872c9ab803ed39c7aa1af4c727)

### R24 — Taskboard behoudt identiteit bij ongewijzigde inhoud

- AO [5112aae517](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/5112aae5173b15ec7f7b5e4c549ff3883f92e91d)
- James Agents [cf2dded66e](https://github.com/iamlukethedev/Hermes3D/commit/cf2dded66ee86437b0da30c946e079d5d8a6407f)

### R25 — WebGL-scène behouden bij reconnect en rosterwissel

- AO [238e6b14c4](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/238e6b14c47cde33407acb4ecdbdd50348741ee8)

### R26 — Loginpogingen tellen op werkelijke credentials

- AO [886c68cbd0](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/886c68cbd0680641ecfc8d916d7cd817c1780f9c)

### R27 — Live-uitvoer van elders gestarte runs tonen

- Sat [9b9318bd1c](https://github.com/satset19/Hermes3D/commit/9b9318bd1c42aa20f6cbb1278b67e88d20b61c2f)
- Sat [9b36e36715](https://github.com/satset19/Hermes3D/commit/9b36e36715e61739743a44fde08359d94313bee3)
- Sat [2a10baceba](https://github.com/satset19/Hermes3D/commit/2a10baceba5e1c2e3a69dabb40c6cfbad908ea43)

### R28 — Rechtstreeks gebruikte pakketten expliciet declareren

- chokdi_staging [c289383ae4](https://github.com/dewa1981/Hermes3D/commit/c289383ae4183d4c03c8fa8d302400182eb779a3)

### R29 — Optionele externe MCPinterface

Package MCP separately. Require bounded history with stable message/run cursors, authorization per agent and reconnect tests that cover a rotated history window.

- ravelwareFahmi [e2b4cd4012](https://github.com/ravelwareFahmi/Hermes3D/commit/e2b4cd40128f943394da7da32306086fba43ba31)

### R30 — Shell bruikbaar tijdens verbinden; preview eerlijk labelen

- v0 [c66d8734d8](https://github.com/bbbbini/revelare-labs/commit/c66d8734d89f83dd355214607fda2c9aaa7a1037)
- v0 [cf766db79b](https://github.com/bbbbini/revelare-labs/commit/cf766db79b8d35d9c339d39b7aab614d01475694)
- v0 [4efbb63824](https://github.com/bbbbini/revelare-labs/commit/4efbb638241ef2bbb53944a28aadf7307075f7bc)

### R31 — Optionele CLIadapter met queue, cancellation en duurzame staat

Keep the CLI adapter separate. Test queue and output limits, single-writer restart recovery, cancellation and usage-limit backpressure before advertising it.

- bbbbini [5bb4f3af71](https://github.com/bbbbini/revelare-labs/commit/5bb4f3af719e84b68b9bceccf6e31b6b102aebe0)

### R32 — Optionele OBS-/wanddisplaymodus

Keep wall display opt-in. Measure frames from the renderer, preserve camera-only mode and verify pause/resume and WebGL context recovery.

- kevin [c6ceba6fae](https://github.com/kvnloo/Hermes3D/commit/c6ceba6fae9d5d1a3a755e4232c1a22b28efe16a)
- kevin [f4b5ead00e](https://github.com/kvnloo/Hermes3D/commit/f4b5ead00e48a00bdc6e8f1208d7997391ef3001)
