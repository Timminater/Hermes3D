import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const VIEWPORT = { width: 1280, height: 720 };
const FIXTURE_GATEWAY = "http://127.0.0.1:9119";
const FIXTURE_AGENTS = [
  { id: "benchmark-ops", name: "Operations", identity: { name: "Operations" } },
  { id: "benchmark-dev", name: "Engineering", identity: { name: "Engineering" } },
  { id: "benchmark-research", name: "Research", identity: { name: "Research" } },
];
const SESSIONS = FIXTURE_AGENTS.map(({ id }) => ({
  key: `agent:${id}:main`,
  displayName: "Studio main",
  updatedAt: 1,
}));
const FONT_BASE = "https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@v1.0.1/packages/data/";
const FONT_FIXTURES = new Map([
  [FONT_BASE + "codepoint-index/plane0/0-ff.json", "0-ff.json"],
  [FONT_BASE + "font-meta/latin.json", "latin.json"],
  [FONT_BASE + "font-files/latin/sans-serif.normal.400.woff", "noto-sans-latin.woff"],
]);

const gatewayMethods = new Map([
  ["connect", {
    type: "hello-ok",
    protocol: 3,
    adapterType: "hermes-agent",
    features: { methods: ["agents.list", "sessions.list", "sessions.preview", "chat.history"] },
    snapshot: { sessionDefaults: { mainKey: "main" } },
  }],
  ["agents.list", { defaultId: FIXTURE_AGENTS[0].id, mainKey: "main", agents: FIXTURE_AGENTS }],
  ["sessions.list", { sessions: SESSIONS }],
  ["sessions.preview", { ts: 1, previews: [] }],
  ["chat.history", { messages: [] }],
  ["config.get", { config: { gateway: { reload: { mode: "hot" } } }, hash: "benchmark" }],
  ["models.list", { models: [] }],
  ["tasks.list", { tasks: [] }],
  ["exec.approvals.get", { file: {} }],
  ["status", { sessions: { recent: [] } }],
]);

async function isolateOffice(context, origin) {
  const methodsSeen = new Set();
  const fixtures = new Map([
    ["/api/studio", {
      settings: {
        version: 1,
        gateway: { url: FIXTURE_GATEWAY, token: "", adapterType: "hermes-agent" },
        activeFloorId: "hermes",
        officeFloors: {},
        avatars: {},
        focused: {},
        deskAssignments: {},
        analytics: {},
        voiceReplies: {},
        office: {},
        standup: {},
        taskBoard: {},
      },
    }],
    ["/api/office/preferences", {
      preferences: { revision: 1, furnitureRevision: 0, onboardingCompleted: true, furniture: null },
    }],
    ["/api/office/standup/meeting", { meeting: null }],
    ["/api/office/standup/config", { config: null }],
    ["/api/task-store", { tasks: [] }],
  ]);

  await context.route((url) => url.origin !== origin, (route) => {
    const file = FONT_FIXTURES.get(route.request().url());
    if (!file || route.request().method() !== "GET") return route.abort();
    return route.fulfill({
      path: fileURLToPath(new URL(`../tests/fixtures/office-benchmark-fonts/${file}`, import.meta.url)),
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await context.route((url) => url.origin === origin && url.pathname.startsWith("/api/"), (route) => {
    const url = new URL(route.request().url());
    if (fixtures.has(url.pathname)) return route.fulfill({ json: fixtures.get(url.pathname) });
    return route.fulfill({ status: 404, json: { error: "Unavailable in the benchmark fixture." } });
  });
  await context.routeWebSocket("**/*", (socket) => {
    const url = new URL(socket.url());
    if (url.host !== new URL(origin).host) return socket.close();
    if (url.pathname === "/_next/hmr") return socket.connectToServer();
    if (url.pathname !== "/api/gateway/ws") return socket.close();
    socket.onMessage((data) => {
      const { id, method } = JSON.parse(String(data));
      methodsSeen.add(method);
      const payload = gatewayMethods.get(method);
      socket.send(JSON.stringify(payload
        ? { type: "res", id, ok: true, payload }
        : { type: "res", id, ok: false, error: {
          code: "fixture.read_only", message: "Unavailable in the benchmark gateway.",
        } }));
    });
    socket.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "benchmark" } }));
  });
  return methodsSeen;
}

function durationMs(value, label) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || number < 1000 || number > 120_000) {
    throw new Error(`${label} must be an integer from 1000 through 120000 milliseconds.`);
  }
  return number;
}

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: "string", default: "http://127.0.0.1:3000" },
      preset: { type: "string", default: "low" },
      "settle-ms": { type: "string", default: "10000" },
      "sample-ms": { type: "string", default: "20000" },
      software: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write("npm run benchmark:office -- [--url LOOPBACK] [--preset low|balanced|ultra] [--settle-ms MS] [--sample-ms MS] [--software]\n");
    return;
  }
  const base = new URL(values.url);
  if (!["http:", "https:"].includes(base.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) || base.username || base.password) {
    throw new Error("Provide an HTTP(S) Studio URL on loopback.");
  }
  const preset = values.preset;
  if (!["low", "balanced", "ultra"].includes(preset)) throw new Error("Choose low, balanced, or ultra.");
  const settleMs = durationMs(values["settle-ms"], "Settle duration");
  const sampleMs = durationMs(values["sample-ms"], "Sample duration");

  const args = values.software ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [];
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args });
  try {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: "block" });
    const methodsSeen = await isolateOffice(context, base.origin);
    await context.addInitScript((quality) => {
      localStorage.setItem("hermes-office-render-mode-v1", "3d");
      localStorage.setItem("hermes-office-graphics-quality-v1", quality);
    }, preset);
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const office = new URL("/office?benchmark=1", base);
    const response = await page.goto(office.href, { waitUntil: "load", timeout: 120_000 });
    if (!response?.ok()) throw new Error(`Office returned HTTP ${response?.status() ?? "unknown"}.`);
    try {
      await page.waitForFunction(({ quality, rosterSize }) => {
        const benchmark = window.__hermes3dOfficeBenchmark?.read();
        return benchmark?.preset === quality && benchmark.agentCount === rosterSize &&
          benchmark.frames > 3 && !benchmark.contextLost;
      }, { quality: preset, rosterSize: FIXTURE_AGENTS.length }, { polling: 250, timeout: 60_000 });
    } catch (error) {
      const readiness = await page.evaluate(() => window.__hermes3dOfficeBenchmark?.read() ?? null);
      throw new Error(`The office did not finish drawing the fixture roster. ${JSON.stringify({
        readiness, methods: [...methodsSeen], pageErrors,
      })}`, { cause: error });
    }

    const rendered = await page.evaluate(async ({ settle, sample, quality, rosterSize }) => {
      const probe = window.__hermes3dOfficeBenchmark;
      if (!probe) throw new Error("The office render probe is unavailable.");
      await new Promise((resolve) => setTimeout(resolve, settle));
      const start = probe.read();
      if (probe !== window.__hermes3dOfficeBenchmark || start.preset !== quality || start.agentCount !== rosterSize ||
          start.contextLost || document.hidden) {
        throw new Error("The office canvas changed or stopped before sampling.");
      }
      probe.begin();
      await new Promise((resolve) => setTimeout(resolve, sample));
      const end = probe.read();
      const stats = probe.finish();
      if (probe !== window.__hermes3dOfficeBenchmark || end.contextLost ||
          stats.contextLosses > 0 || stats.visibilityChanges > 0) {
        throw new Error("The office canvas changed, lost WebGL, or went into the background during sampling.");
      }
      return { stats, start, end, userAgent: navigator.userAgent, devicePixelRatio };
    }, { settle: settleMs, sample: sampleMs, quality: preset, rosterSize: FIXTURE_AGENTS.length });
    if (pageErrors.length > 0) throw new Error(`The office raised a page error: ${pageErrors[0]}`);
    const { stats, start, end, userAgent, devicePixelRatio } = rendered;
    if (stats.renderCount < 2 || !stats.medianFrameMs) throw new Error("The office did not complete enough frames for a median.");

    process.stdout.write(JSON.stringify({
      schemaVersion: 1,
      viewport: VIEWPORT,
      devicePixelRatio,
      preset: end.preset,
      agentCount: end.agentCount,
      browser: { name: "Chromium", version: browser.version(), userAgent },
      renderer: end.renderer,
      settleMs,
      requestedSampleMs: sampleMs,
      elapsedMs: stats.elapsedMs,
      renderCount: stats.renderCount,
      medianFrameMs: stats.medianFrameMs,
      medianFps: 1000 / stats.medianFrameMs,
      measuredFps: stats.renderCount * 1000 / stats.elapsedMs,
      canvasBefore: start.canvas,
      canvasAfter: end.canvas,
    }, null, 2) + "\n");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(`Office benchmark failed: ${error.message}\n`);
  process.exitCode = 1;
});
