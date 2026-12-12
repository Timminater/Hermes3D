import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

async function mockNativeGateway(page: Page, { holdFirst = false } = {}) {
  await stubStudioRoute(page, {
    version: 1,
    gateway: { url: "http://127.0.0.1:9119", token: "", adapterType: "hermes-agent" },
    avatars: {},
    focused: {},
  });
  const task = { id: "kanban:default:fixture-task", title: "Fixture Kanban task", description: "",
    status: "inbox", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
  const methods = ["agents.list", "tasks.list", "tasks.update", "sessions.list"];
  let socket: WebSocketRoute | undefined;
  let connections = 0;
  let acknowledge: (() => void) | undefined;
  let rosterSize = 1;
  let rosterReadAt = 0;
  const taskUpdates: Array<{ title?: string; description?: string }> = [];
  await page.routeWebSocket("**/api/gateway/ws", (route) => {
    socket = route;
    route.onMessage((data) => {
      const { id, method, params } = JSON.parse(String(data)) as {
        id: string; method: string; params?: { title?: string; description?: string };
      };
      const reply = (payload: unknown) => route.send(JSON.stringify({ type: "res", id, ok: true, payload }));
      switch (method) {
        case "connect": {
          connections += 1;
          const accept = () => reply({ type: "hello-ok", protocol: 3, adapterType: "hermes-agent", features: { methods } });
          if (connections === 1 && !holdFirst) accept();
          else acknowledge = accept;
          break;
        }
        case "agents.list": {
          rosterReadAt = Date.now();
          const roster = [{ id: "one", name: "Fixture Agent", identity: { name: "Fixture Agent" } }];
          if (rosterSize === 2) roster.push({ id: "two", name: "Second Fixture", identity: { name: "Second Fixture" } });
          reply({ defaultId: "one", mainKey: "main", agents: roster });
          break;
        }
        case "config.get": reply({ config: { gateway: { reload: { mode: "hot" } } }, hash: "fixture" }); break;
        case "tasks.list": reply({ board: "default", tasks: [task] }); break;
        case "tasks.update": {
          taskUpdates.push(params ?? {});
          if (params?.title !== undefined) task.title = params.title.trim();
          if (params?.description !== undefined) task.description = params.description;
          reply(task);
          break;
        }
        case "models.list": reply({ models: [] }); break;
        case "sessions.list": reply({ sessions: [] }); break;
        default: reply({});
      }
    });
    route.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "fixture" } }));
  });
  return {
    get connections() { return connections; },
    get rosterReadAt() { return rosterReadAt; },
    taskUpdates,
    accept: () => acknowledge?.(),
    addAgent: () => {
      rosterSize = 2;
      socket?.send(JSON.stringify({ type: "event", event: "presence", payload: {} }));
    },
    disconnect: async () => { await socket?.close({ code: 1012, reason: "fixture restart" }); },
  };
}

test("keeps the mobile office, settings and Kanban reachable while connecting and offline", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    const gateway = await mockNativeGateway(page, { holdFirst: true });
    await page.addInitScript(() => localStorage.setItem("hermes-office-render-mode-v1", "2d"));
    await page.goto("/office");
    await expect.poll(() => gateway.connections).toBe(1);
    await expect(page.getByRole("status").filter({ hasText: "Office preview · connecting to runtime" })).toBeVisible();
    await expect(page.getByText("2D PIXEL")).toBeVisible();
    await page.getByRole("button", { name: "Open headquarters sidebar" }).tap();
    await page.getByRole("button", { name: "Collapse headquarters sidebar" }).tap();
    await page.getByRole("button", { name: "Studio settings" }).tap();
    const closeSettings = page.getByRole("button", { name: "Close studio settings" });
    await expect(closeSettings).toBeVisible();
    await closeSettings.tap();
    await expect(closeSettings).toBeHidden();

    gateway.accept();
    await expect(page.getByTitle("Runtime: hermes-agent (connected)")).toBeVisible();
    const desk = page.getByRole("button", { name: "Open Kanban desk" });
    await desk.tap();
    const board = page.getByRole("dialog", { name: "Kanban Board" });
    await expect(board).toBeVisible();
    await expect(board.getByRole("button", { name: "New Task" })).toBeDisabled();
    await board.getByRole("button", { name: /Fixture Kanban task/ }).tap();
    const title = board.getByLabel("Title", { exact: true });
    await expect(title).toBeEnabled();
    await expect(board.getByRole("button", { name: "Delete Task" })).toBeDisabled();
    await title.fill("");
    await title.pressSequentially("Mobile task draft ");
    await expect(title).toHaveValue("Mobile task draft ");
    expect(gateway.taskUpdates).toEqual([]);
    await board.getByLabel("Description", { exact: true }).tap();
    await expect.poll(() => gateway.taskUpdates).toEqual([
      expect.objectContaining({ title: "Mobile task draft " }),
    ]);
    await expect(title).toHaveValue("Mobile task draft");
    await board.getByRole("button", { name: "Close task details" }).tap();
    await board.getByRole("button", { name: "Close Kanban Board" }).tap();
    await expect(desk).toBeFocused();

    await gateway.disconnect();
    await expect(page.getByRole("status").filter({ hasText: /Office preview/ })).toBeVisible();
    await desk.tap();
    await board.getByRole("button", { name: /Mobile task draft/ }).tap();
    await expect(title).toBeDisabled();
    await board.getByRole("button", { name: "Close Kanban Board" }).tap();
    await page.getByRole("button", { name: "Runtime connection", exact: true }).tap();
    await page.getByRole("button", { name: "Close connection setup" }).tap();
    await expect(page.getByTitle("Switch to the 3D office")).toBeEnabled();
  } finally {
    await context.close();
  }
});

test("preserves the original 3D canvas across a roster change and reconnect", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 440, height: 400 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("hermes-office-render-mode-v1", "3d");
    localStorage.setItem("hermes-office-graphics-quality-v1", "low");
  });
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => route.abort());
  const gateway = await mockNativeGateway(page);
  await page.goto("/office");
  const canvas = page.getByTestId("office-3d-scene").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 40_000 });
  await expect.poll(async () => /1\s+idle/i.test(await page.locator("body").innerText()), { timeout: 30_000 }).toBe(true);
  const original = await canvas.elementHandle();
  const sameCanvas = () => canvas.evaluate((current, initial) => current === initial, original, { timeout: 20_000 });
  await expect.poll(() => Date.now() - gateway.rosterReadAt, { timeout: 10_000 }).toBeGreaterThan(3_100);
  gateway.addAgent();
  await expect.poll(async () => /2\s+idle/i.test(await page.locator("body").innerText()), { timeout: 30_000 }).toBe(true);
  expect(await sameCanvas()).toBe(true);
  await gateway.disconnect();
  await expect.poll(() => gateway.connections, { timeout: 30_000 }).toBe(2);
  await expect(page.getByTitle("Runtime: hermes-agent (connecting)")).toBeVisible();
  expect(await sameCanvas()).toBe(true);
  gateway.accept();
  await expect(page.getByTitle("Runtime: hermes-agent (connected)")).toBeVisible({ timeout: 20_000 });
  expect(await sameCanvas()).toBe(true);
  await page.getByRole("button", { name: "Studio settings" }).click();
  await expect(page.getByLabel("Reduce motion in the 3D office")).toBeChecked();
});

test("keeps shared onboarding unfinished and retryable when a completion conflicts", async ({ page }) => {
  await stubStudioRoute(page);
  await page.addInitScript(() => localStorage.setItem("hermes-office-render-mode-v1", "2d"));
  await page.routeWebSocket("**/api/gateway/ws", (route) => route.close({ code: 1012, reason: "offline fixture" }));
  const attempts: number[] = [];
  let releaseFirst!: () => void;
  const firstConfirmation = new Promise<void>((resolve) => { releaseFirst = resolve; });
  await page.route("**/api/office/preferences", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: { preferences: { revision: 0, furnitureRevision: 0, onboardingCompleted: false, furniture: null } } });
      return;
    }
    const patch = request.postDataJSON() as { expectedRevision: number; onboardingCompleted: boolean };
    expect(patch.onboardingCompleted).toBe(true);
    attempts.push(patch.expectedRevision);
    if (attempts.length === 1) await firstConfirmation;
    const confirmed = attempts.length === 3;
    await route.fulfill({
      status: confirmed ? 200 : 409,
      json: {
        preferences: { revision: attempts.length, furnitureRevision: 0, onboardingCompleted: confirmed, furniture: null },
        ...(confirmed ? {} : { error: "The shared office changed in another session." }),
      },
    });
  });
  await page.goto("/office");
  const setup = page.getByRole("button", { name: "Set up office" });
  const dialog = page.getByRole("dialog", { name: "Office onboarding" });
  const close = dialog.getByRole("button", { name: "Close onboarding" });
  await setup.click();
  await close.click();
  await expect.poll(() => attempts).toEqual([0]);
  await expect(dialog).toBeVisible();
  await expect(close).toBeDisabled();
  releaseFirst();
  await expect(dialog.getByRole("alert")).toHaveText("The shared office changed in another session.");
  await dialog.getByRole("button", { name: "Return to office" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(setup).toBeVisible();
  expect(attempts).toEqual([0]);

  await setup.click();
  await close.click();
  await expect(dialog.getByRole("alert")).toHaveText("The shared office changed in another session.");
  await dialog.getByRole("button", { name: "Retry saving setup" }).click();
  await expect.poll(() => attempts).toEqual([0, 1, 2]);
  await expect(dialog).toHaveCount(0);
  await expect(setup).toHaveCount(0);
});
