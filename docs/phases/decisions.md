# Decisions and office visibility

Open **Decisions** in the headquarters sidebar to review pending execution requests. The badge counts current requests across agents and sessions, including profiles hidden from the floor. Requests with unknown agents retain their original session when the gateway supplied one.

Each card shows the agent, session, command, expiry and gateway-provided choices. Buttons send the exact gateway approval ID and wait for the gateway response. A rejected request shows the gateway error on its card while the request is pending. A settled or expired request leaves the list. An offline or unsupported runtime has its own status in the panel.

The queue uses the connected runtime's existing approval event stream and `exec.approval.resolve` method. Native Hermes Agent routes responses to the originating session, and the standalone adapter routes them to the originating run. Coverage follows the approval events each adapter exposes to this connection. The queue makes no claim about external approval prompts that the gateway has not delivered. The standalone adapter replays its pending requests on reconnect.

Use **Office visibility** in the same panel to hide or restore a profile on the 3D and 2D floors and the read-only stream. Visibility starts enabled for every profile and is saved locally per gateway URL, in the browser's storage for the Studio origin. A stream opened under the same origin and browser storage uses the same visibility choices. Profile management, chat, approval routing and the default profile still use the full roster. Hidden profiles can participate in standup without an avatar walking to a seat.

The central queue takes its design cue from the waiting station in [onursi/Hermes3D](https://github.com/onursi/Hermes3D/commit/1b698e6efc6b6d2dd721504f72e28c9c9e9ce995). The visibility control draws on [wahyusurya/Hermes3D](https://github.com/wahyusurya/Hermes3D/commit/11b157ab077c64db92fdb33063cd757ac734dcc4). The application implements visibility at the scene boundary and retains the gateway profile list.
