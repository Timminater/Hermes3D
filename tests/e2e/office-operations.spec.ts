import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

async function installWorkspaceFixture(page: Page) {
  const writes: string[] = [];
  await page.route("**/api/office/preferences", (route) => {
    const method = route.request().method();
    if (method !== "GET") writes.push(method);
    return route.fulfill({
      json: { preferences: { revision: 1, furnitureRevision: 1, furniture: [], onboardingCompleted: true } },
    });
  });
  return writes;
}

async function installGatewayFixture(page: Page, withDepartment = false) {
  await stubStudioRoute(page, {
    version: 1,
    gateway: { url: "http://127.0.0.1:9119", token: "", adapterType: "hermes-agent" },
    organizations: withDepartment ? {
      "http://localhost:9119": {
        revision: 1,
        departments: [{ id: "support", name: "Support", leadId: "fixture" }],
        members: [{ agentId: "fixture", role: "Manager", departmentId: "support", managerId: null }],
      },
    } : undefined,
    avatars: {},
    focused: {},
  });
  const calls: string[] = [];
  let activeSocket: WebSocketRoute | undefined;
  const methods = ["agents.list", "sessions.list", "tasks.list", "exec.approval.resolve"];

  await page.routeWebSocket("**/api/gateway/ws", (socket) => {
    activeSocket = socket;
    socket.onMessage((data) => {
      const { id, method } = JSON.parse(String(data)) as { id: string; method: string };
      calls.push(method);
      const reply = (payload: unknown) => socket.send(JSON.stringify({ type: "res", id, ok: true, payload }));
      switch (method) {
        case "connect":
          reply({ type: "hello-ok", protocol: 3, adapterType: "hermes-agent", features: { methods } });
          break;
        case "agents.list":
          reply({
            defaultId: "fixture",
            mainKey: "main",
            agents: [{ id: "fixture", identity: { name: "Fixture Agent" } }],
          });
          break;
        case "sessions.list":
          reply({ sessions: [] });
          break;
        case "tasks.list":
          reply({ board: "default", tasks: [] });
          break;
        default:
          reply({});
      }
    });
    socket.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "fixture" } }));
  });

  return {
    calls,
    emit(event: string, payload: unknown) {
      if (!activeSocket) throw new Error("The gateway fixture is disconnected");
      activeSocket.send(JSON.stringify({ type: "event", event, payload }));
    },
  };
}

for (const viewport of [
  { label: "desktop", width: 1200, height: 780 },
  { label: "compact landscape", width: 720, height: 400 },
]) {
  test(`reaches HQ panels and pending decisions in a ${viewport.label} viewport`, async ({ page }) => {
    test.setTimeout(75_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.addInitScript(() => localStorage.setItem("hermes-office-render-mode-v1", "2d"));
    await installWorkspaceFixture(page);
    const gateway = await installGatewayFixture(page);
    await page.goto("/office");
    await expect(page.getByTitle("Runtime: hermes-agent (connected)")).toBeVisible({ timeout: 25_000 });
    await expect.poll(() => gateway.calls.includes("agents.list")).toBe(true);
    await expect(page.getByText("2D PIXEL")).toBeVisible();

    const open = page.getByRole("button", { name: "Open headquarters sidebar" });
    const close = page.getByRole("button", { name: "Collapse headquarters sidebar" });
    const tabs = page.getByRole("tablist", { name: "Headquarters panels" });
    await open.click();
    await expect(tabs.getByRole("tab", { name: "Inbox" })).toHaveAttribute("aria-selected", "true");
    for (const name of ["Kanban", "Projects", "Knowledge", "Health", "Organization", "Stations", "Team runs"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel", { name, exact: true })).toBeVisible();
    }
    await tabs.getByRole("tab", { name: "Team runs" }).press("Home");
    await expect(tabs.getByRole("tab", { name: "Inbox" })).toBeFocused();
    await close.click();

    const now = Date.now();
    gateway.emit("exec.approval.requested", {
      id: "fixture-approval",
      request: { command: "npm run test", agentId: "fixture", sessionKey: "agent:fixture:main" },
      createdAtMs: now,
      expiresAtMs: now + 60_000,
    });
    await page.getByRole("button", { name: "Review pending decisions (1)" }).click();
    const decisions = page.getByRole("tabpanel", { name: /Decisions/ });
    await expect(decisions.getByRole("heading", { name: "Pending approvals" })).toBeVisible();
    await expect(decisions.getByText("npm run test", { exact: true })).toBeVisible();
    await expect(decisions.getByRole("heading", { name: "Office visibility" })).toBeAttached();
    expect(gateway.calls).not.toContain("exec.approval.resolve");
  });
}

test("keeps the Courtyard layout, its furnishings and its chosen theme after reload", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 460, height: 420 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("hermes-office-render-mode-v1", "3d");
    localStorage.setItem("hermes-office-graphics-quality-v1", "low");
    if (localStorage.getItem("hermes-office-furniture-v9:courtyard:hermes") === null) {
      localStorage.setItem("hermes-office-furniture-v9:courtyard:hermes", "[]");
    }
    // Leave enough time between software-rendered frames for UI interactions.
    window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 100);
    window.cancelAnimationFrame = (handle) => window.clearTimeout(handle);
  });
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => route.abort());
  await stubStudioRoute(page);
  await page.routeWebSocket("**/api/gateway/ws", (socket) => socket.close({ code: 1012, reason: "offline fixture" }));
  const workspaceWrites = await installWorkspaceFixture(page);
  await page.goto("/office");

  const scene = page.getByTestId("office-3d-scene");
  const openSettings = page.getByRole("button", { name: "Studio settings" });
  const layout = page.getByRole("combobox", { name: "3D office layout" });
  const theme = page.getByRole("combobox", { name: "3D office theme" });
  await expect(scene).toHaveAttribute("data-office-layout", "standard", { timeout: 40_000 });
  await openSettings.press("Enter");
  await theme.selectOption("forest-lodge");
  await layout.selectOption("courtyard");
  await expect(scene).toHaveAttribute("data-office-layout", "courtyard");
  await expect(scene).toHaveAttribute("data-office-theme", "forest-lodge");
  await page.getByTitle("Edit office", { exact: true }).press("Enter");
  page.once("dialog", async (dialog) => {
    expect(dialog.type()).toBe("confirm");
    await dialog.accept();
  });
  await page.getByRole("button", { name: "Reset", exact: true }).press("Enter");

  const readDeskCount = () => page.evaluate(() => {
    const raw = localStorage.getItem("hermes-office-furniture-v9:courtyard:hermes") ?? "[]";
    const items = JSON.parse(raw) as { type: string }[];
    return items.filter(({ type }) => type === "desk_cubicle").length;
  });
  await expect.poll(readDeskCount).toBe(12);
  await page.reload();
  await expect(scene).toHaveAttribute("data-office-layout", "courtyard", { timeout: 40_000 });
  await expect(scene).toHaveAttribute("data-office-theme", "forest-lodge");
  await expect.poll(readDeskCount).toBe(12);

  await openSettings.press("Enter");
  await expect(layout).toHaveValue("courtyard");
  await expect(theme).toHaveValue("forest-lodge");
  await layout.selectOption("standard");
  await expect(scene).toHaveAttribute("data-office-layout", "standard");
  await expect(scene).toHaveAttribute("data-office-theme", "forest-lodge");
  expect(workspaceWrites).toEqual([]);
});

test("camera-only SPEAKER mode frames a live reply and returns without showing its text", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 400, height: 320 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("hermes-office-graphics-quality-v1", "low"));
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => route.abort());
  const workspaceWrites = await installWorkspaceFixture(page);
  const gateway = await installGatewayFixture(page);
  await page.goto("/office?stream=1&camera=SPEAKER&fps=12&dpr=0.75&shadows=0");
  const stream = page.locator("[data-stream-output='1']");
  const canvas = stream.locator("canvas");
  const shot = () => canvas.getAttribute("data-office-camera-shot");
  await expect(canvas).toBeVisible({ timeout: 40_000 });
  await expect.poll(() => gateway.calls.includes("agents.list"), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__hermes3dStream?.frames ?? 0), { timeout: 25_000 }).toBeGreaterThan(5);
  expect(await shot()).toBeNull();

  const reply = "Private fixture reply";
  gateway.emit("office.speech", { agentId: "fixture", name: "Fixture Agent", text: reply, atMs: Date.now() });
  await expect(canvas).toHaveAttribute("data-office-camera-shot", "speaker", { timeout: 20_000 });
  await expect(page.getByText(reply, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(shot, { timeout: 25_000 }).toBeNull();
  expect(workspaceWrites).toEqual([]);
  expect(gateway.calls.every((method) => method === "connect" || method === "agents.list")).toBe(true);
});

test("shares the department layout between Pixel and 3D without saving generated furniture", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 430, height: 690 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("hermes-office-render-mode-v1", "2d");
    window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 80);
    window.cancelAnimationFrame = (handle) => window.clearTimeout(handle);
  });
  const fonts = new Map([
    ["codepoint-index/plane0/0-ff.json", "0-ff.json"],
    ["font-meta/latin.json", "latin.json"],
    ["font-files/latin/sans-serif.normal.100.woff", "noto-sans-latin.woff"],
    ["font-files/latin/sans-serif.normal.400.woff", "noto-sans-latin.woff"],
  ]);
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => {
    const file = fonts.get(route.request().url().split("/packages/data/")[1]);
    return file ? route.fulfill({
      path: `tests/fixtures/office-benchmark-fonts/${file}`,
      headers: { "Access-Control-Allow-Origin": "*" },
    }) : route.abort();
  });
  const writes = await installWorkspaceFixture(page);
  await installGatewayFixture(page, true);
  await page.goto("/office");
  await expect(page.locator('[data-office-layout="standard"]')).toHaveAttribute("data-department-count", "1", { timeout: 25_000 });
  const settings = page.getByRole("button", { name: "Studio settings" });
  await settings.click();
  const layout = page.getByRole("combobox", { name: "2D office layout" });
  await layout.selectOption("departments");
  await expect(page.locator('[data-office-layout="departments"] canvas').first()).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-office-layout="departments"]')).toHaveAttribute("data-department-count", "1");
  await page.getByTitle("Switch to the 3D office").click();
  const scene = page.getByTestId("office-3d-scene");
  await expect(scene).toHaveAttribute("data-office-layout", "departments", { timeout: 40_000 });
  await expect(scene).toHaveAttribute("data-department-count", "1");
  await expect(scene.locator("canvas").first()).toBeVisible();
  const nameplate = scene.locator("[data-agent-nameplate]").filter({ hasText: "Fixture" });
  await expect(nameplate).toBeVisible();
  await expect(nameplate).toHaveCSS("font-size", /^(15|19|22)px$/);
  await expect(nameplate).toHaveCSS("pointer-events", "none");
  await settings.press("Enter");
  await page.getByRole("combobox", { name: "3D office layout" }).selectOption("standard");
  await expect(scene).toHaveAttribute("data-office-layout", "standard");
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
