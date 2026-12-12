import { expect, test, type WebSocketRoute } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--enable-unsafe-swiftshader"],
  },
});

test("renders camera-only frames and recovers without mutating the studio", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 400, height: 320 });
  await page.addInitScript(() => {
    localStorage.setItem("hermes-office-render-mode-v1", "2d");
    localStorage.setItem("hermes-office-graphics-quality-v1", "low");
  });
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => route.abort());
  await stubStudioRoute(page, {
    version: 1,
    gateway: { url: "http://127.0.0.1:9119", token: "", adapterType: "hermes-agent" },
    avatars: {},
    focused: {},
  });
  await page.route("**/api/office/preferences", (route) => route.fulfill({ json: {
    preferences: { revision: 1, furnitureRevision: 1, furniture: [], onboardingCompleted: true },
  } }));
  const writes: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/") && request.method() !== "GET") {
      writes.push(request.method());
    }
  });

  const rpc: string[] = [];
  let rosterReads = 0;
  const sockets = new Set<WebSocketRoute>();
  await page.routeWebSocket("**/api/gateway/ws", (socket) => {
    sockets.add(socket);
    socket.onMessage((data) => {
      const { id, method } = JSON.parse(String(data)) as { id: string; method: string };
      rpc.push(method);
      let payload: unknown;
      if (method === "connect") {
        payload = { type: "hello-ok", protocol: 3, adapterType: "hermes-agent", features: { methods: ["agents.list", "sessions.list"] } };
      } else if (method === "agents.list") {
        rosterReads += 1;
        payload = {
          defaultId: "fixture", mainKey: "main",
          agents: [{ id: "fixture", identity: { name: "Fixture Agent" } }],
        };
      } else if (method === "sessions.list") {
        // If a display tries to bootstrap chat, it will find an existing main session.
        payload = { sessions: [{ key: "agent:fixture:main", displayName: "Studio main", updatedAt: 1 }] };
      } else {
        socket.send(JSON.stringify({ type: "res", id, ok: false, error: { code: "fixture.read_only", message: "Unexpected display RPC" } }));
        return;
      }
      socket.send(JSON.stringify({ type: "res", id, ok: true, payload }));
    });
    socket.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "fixture" } }));
  });

  await page.goto("/office?stream=1&fps=12&dpr=0.75&shadows=0&camera=ORBIT");
  const stream = page.locator("[data-stream-output='1']");
  const canvas = stream.locator("canvas");
  const readFrames = () => page.evaluate(() => window.__hermes3dStream?.frames ?? 0);
  const readState = () => page.evaluate(() => window.__hermes3dStream?.state);
  await expect(canvas).toBeVisible({ timeout: 45_000 });
  await expect.poll(readFrames, { timeout: 30_000 }).toBeGreaterThan(5);
  await expect.poll(() => rosterReads, { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await canvas.evaluate((element: HTMLCanvasElement) => ({
    size: [element.width, element.height],
    coversViewport: [[1, 1], [innerWidth - 1, 1], [1, innerHeight - 1],
      [innerWidth - 1, innerHeight - 1], [innerWidth / 2, innerHeight / 2]]
      .every(([x, y]) => document.elementFromPoint(x, y) === element),
  }))).toEqual({ size: [300, 240], coversViewport: true });

  const screenDraws = await canvas.evaluateHandle((element: HTMLCanvasElement) => {
    const gl = element.getContext("webgl2")!;
    const drawElements = gl.drawElements.bind(gl);
    let draws = 0;
    gl.drawElements = (...args) => {
      drawElements(...args);
      if (gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) === null) draws += 1;
    };
    return () => draws;
  });
  const sample = () => page.evaluate(() => ({ frames: window.__hermes3dStream!.frames, time: performance.now() }));
  const start = await sample();
  await expect.poll(readFrames, { timeout: 25_000 }).toBeGreaterThan(start.frames + 11);
  const end = await sample();
  const measuredFps = (end.frames - start.frames) * 1000 / (end.time - start.time);
  expect(measuredFps).toBeLessThan(12.8);
  expect(await screenDraws.evaluate((read) => read())).toBeGreaterThan(0);
  await test.info().attach("stream-render-sample", {
    body: JSON.stringify({ canvas: [300, 240], fpsCap: 12, measuredFps }),
    contentType: "application/json",
  });
  await screenDraws.dispose();

  await page.keyboard.press("Space");
  await expect.poll(readState).toBe("paused");
  const pausedFrames = await readFrames();
  const afterPause = await page.evaluate(() => new Promise<number>((resolve) => {
    window.setTimeout(() => resolve(window.__hermes3dStream!.frames), 300);
  }));
  expect(afterPause).toBe(pausedFrames);
  await page.keyboard.press("Space");
  await expect.poll(readFrames).toBeGreaterThan(pausedFrames);

  const original = await canvas.elementHandle();
  await canvas.evaluate((element: HTMLCanvasElement) => {
    const gl = element.getContext("webgl2")!;
    const extension = gl.getExtension("WEBGL_lose_context")!;
    element.addEventListener("webglcontextlost", () => window.setTimeout(() => extension.restoreContext(), 1500), { once: true });
    extension.loseContext();
  });
  await expect.poll(readState).toBe("context-lost");
  const lostFrames = await readFrames();
  await expect.poll(readFrames, { timeout: 20_000 }).toBeGreaterThan(lostFrames);
  expect(await canvas.evaluate((current, initial) => current === initial, original)).toBe(true);

  const firstRosterReads = rosterReads;
  for (const socket of sockets) await socket.close({ code: 1012, reason: "fixture restart" });
  await expect.poll(() => rosterReads, { timeout: 30_000 }).toBeGreaterThan(firstRosterReads);
  expect(await canvas.evaluate((current, initial) => current === initial, original)).toBe(true);
  expect(writes).toEqual([]);
  expect(rpc.every((method) => ["connect", "agents.list"].includes(method))).toBe(true);

  await page.keyboard.press("r");
  await expect.poll(() => canvas.evaluate((current, initial) => current === initial, original)).toBe(false);
  await expect.poll(readFrames, { timeout: 20_000 }).toBeGreaterThan(1);
  expect(await page.evaluate(() => localStorage.getItem("hermes-office-render-mode-v1"))).toBe("2d");

  await page.goto("/office?fps=12");
  await expect(page.getByText("2D PIXEL")).toBeVisible({ timeout: 20_000 });
  await expect(stream).toHaveCount(0);
  expect(await page.evaluate(() => window.__hermes3dStream)).toBeUndefined();
});
