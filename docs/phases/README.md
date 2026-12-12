# Three follow-up phases

See also the [HR manager and staffing guide](hr.md) for the subsequent standalone extension (R99–R130).

This guide covers the 18 additions to the [original integration](../fork-consolidation.md). The [register](status.json) links each implementation to its source. See [validation](validation.md) for what was exercised and the limits of each check.

Open **HQ** from the right edge of the office. Some panels require capabilities from the connected runtime. The amber count is a shortcut to pending decisions. Use the Left and Right Arrow keys to move between tabs. In Analytics, select **Back To HQ** to return.

The links below identify the source revisions used for design and comparison. We checked each repository’s license at the cited revision against the [Hermes3D license](../../LICENSE). All 18 primary revisions and the two supporting [team-run revisions](teams.md#donor-references) matched. Each feature was adapted to this branch’s runtime, storage and rendering contracts.

## Phase 1 · Decisions, activity and profile health

| Module | Instructions | Source and author | Implementation |
| --- | --- | --- | --- |
| R34 | [Decisions for all sessions](decisions.md) | [onursi](https://github.com/onursi/Hermes3D/commit/1b698e6efc6b6d2dd721504f72e28c9c9e9ce995) · Onur Sinoplu | `c842585`, `f581e1d` |
| R35 | [Live subagents and tokens per reply](telemetry.md) | [kpimchanoknaboon-prog](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/57db00b3f11e698fa8b5725b643db9e4e1f3614c) · AO | `0111a86`, `51ddb19`, `f581e1d` |
| R36 | [Active Kanban run at the desk monitor](monitor.md) | [EuphoriaLux](https://github.com/EuphoriaLux/Hermes3D/commit/b92984e3b7ac72aa86fd9f2ee3a259727a8b981e) · Twisto | `40b0a45`, `f581e1d` |
| R40 | [Profile file health](health.md) | [iamlukethedev](https://github.com/iamlukethedev/Hermes3D/commit/ff07d55673706ad975df700445122c1643ee979f) · Twisto | `1fe493e`, `59a8805` |
| R46 | [Office profile visibility](decisions.md) | [wahyusurya](https://github.com/wahyusurya/Hermes3D/commit/11b157ab077c64db92fdb33063cd757ac734dcc4) · wahyusurya | `c842585` |

## Phase 2 · Teams, projects and work routing

| Module | Instructions | Source and author | Implementation |
| --- | --- | --- | --- |
| R33 | [Team run coordination](teams.md) | [satset19](https://github.com/satset19/Hermes3D/commit/6dc56588921bc3b9a6db7f64457bb9840461f1ff) · Sat | `493d299`, `f581e1d` |
| R37 | [Active repository](projects.md) | [wahyusurya](https://github.com/wahyusurya/Hermes3D/commit/eabea7ba330e43b546f3c020af2c234b1b336b60) · wahyusurya | `a456f6a`, `59a8805` |
| R38 | [Departments and reporting lines](organization.md) | [sprout-main](https://github.com/sprout-main/Hermes3D/commit/4019204e724c178e25521add6bfb659dde789321) · sprout-main | `9398708` |
| R39 | [Stand-up actions on native Kanban](handoff.md) | [EuphoriaLux](https://github.com/EuphoriaLux/Hermes3D/commit/0859570331629db1b9eeaa19634635a2bd62c8ca) · Twisto | `bdeed0c`, `59a8805` |
| R41 | [Project briefing with sources](projects.md) | [onursi](https://github.com/onursi/Hermes3D/commit/fd7aa14deececf29aa5208ef525f20fc092ee0b0) · Codex | `a456f6a`, `59a8805` |
| R44 | [Desk assignment by department](organization.md) | [iamlukethedev](https://github.com/iamlukethedev/Hermes3D/commit/042a0d6fa383ffe6901bc0be7a26853d813ece8d) · fazaalfarisi2812-ui | `9398708` |

## Phase 3 · Mobile and 3D office

| Module | Instructions | Source and author | Implementation |
| --- | --- | --- | --- |
| R45 | [Mobile chat](mobile.md) | [onursi](https://github.com/onursi/Hermes3D/commit/3c6f2caf9145c19a13ea4c4fdcca3232f7cdda51) · Codex | `473356b`, `f377ad9`, `e7dfe98`, `e7abed2` |
| R48 | [Alternative floor plan](layout.md) | [dellanio](https://github.com/dellanio/Hermes3D/commit/47729da01463f0855909b9d412d05d51bfdfe611) · Dellanio | `57eb092`, `fcd9cd2`, `e7dfe98` |
| R49 | [Speaker camera](camera.md) | [kpimchanoknaboon-prog](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/f1e4e97437476699534a20bf57d00aef3da27912) · AO | `b750500` |
| R50 | [Office stations](stations.md) | [DavidChnn](https://github.com/DavidChnn/Hermes3D/commit/4f54f56b9a5ec76316e43222cdb81589a6da1a7c) · DavidChnn | `2d2c881`, `fcd9cd2` |
| R51 | [Room sound controls](stations.md) | [onursi](https://github.com/onursi/Hermes3D/commit/ad963390f6c2eaaafa72f1e9245153a9f00348ee) · Codex | `2d2c881` |
| R52 | [Avatar selection](camera.md) | [kpimchanoknaboon-prog](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/b35b66ecb31ee93964989ecdb347642caada8045) · AO | `b750500` |
| R53 | [Office rendering benchmark](benchmark.md) | [onursi](https://github.com/onursi/Hermes3D/commit/b73c09b8b737c1ccfa5ea6656210f0eaf7641210) · Onur Sinoplu | `44b9961`, `e058a72`, `ad74078`, `374d8be` |
