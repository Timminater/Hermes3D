import { expect, test, type Page } from "@playwright/test";
import { normalizeStudioSettings, sanitizeStudioSettings } from "@/lib/studio/settings";

const LOCAL_GATEWAY = "ws://localhost:21111";
const REMOTE_GATEWAY = "ws://127.0.0.1:21112";

async function mockChat(page: Page) {
  const localSends: Array<{ sessionKey: string; message: string }> = [];
  const remoteSends: Array<{ agentId: string; message: string }> = [];
  const settingsWrites: string[] = [];
  const localAgents = [
    { id: "local-a", name: "Local Alpha" },
    { id: "local-b", name: "Local Beta" },
  ];
  const settings = sanitizeStudioSettings(normalizeStudioSettings({
    version: 1,
    gateway: { url: LOCAL_GATEWAY, adapterType: "hermes" },
    office: { [LOCAL_GATEWAY]: { remoteOfficeEnabled: true, remoteOfficeSourceKind: "hermes_gateway", remoteOfficeGatewayUrl: REMOTE_GATEWAY } },
  }));
  await page.addInitScript(() => localStorage.setItem("hermes-office-render-mode-v1", "2d"));
  await page.route("**/api/studio", async (route) => {
    if (route.request().method() === "PUT") settingsWrites.push(route.request().postData() ?? "");
    await route.fulfill({ json: { settings } });
  });
  await page.route("**/api/office/preferences", (route) => route.fulfill({ json: {
    preferences: { revision: 1, furnitureRevision: 1, furniture: [], onboardingCompleted: true },
  } }));
  await page.route("**/api/office/remote-message", async (route) => {
    remoteSends.push(route.request().postDataJSON());
    await route.fulfill({ json: { assistantText: "Remote response" } });
  });
  await page.route("**/api/office/presence?source=remote_gateway*", (route) => route.fulfill({ json: {
    workspaceId: "remote-gateway", timestamp: new Date().toISOString(),
    agents: [{ agentId: "remote-a", name: "Remote Alpha", state: "idle" }],
  } }));
  await page.routeWebSocket("**/api/gateway/ws", (socket) => {
    const agents = localAgents.map(({ id, name }) => ({ id, name, identity: { name } }));
    const sessions = agents.map(({ id }) => ({ key: `agent:${id}:main`, agentId: id }));
    socket.onMessage((data) => {
      const { id, method, params } = JSON.parse(String(data));
      let payload: unknown;
      switch (method) {
        case "connect": payload = {
          type: "hello-ok", protocol: 3, adapterType: "hermes", features: { methods: ["agents.list", "sessions.list", "chat.history", "chat.send"] },
          snapshot: { health: { agents: agents.map((agent) => ({ agentId: agent.id, name: agent.name, isDefault: agent.id === agents[0].id })), defaultAgentId: agents[0].id } },
        }; break;
        case "agents.list": payload = { defaultId: agents[0].id, mainKey: "main", agents }; break;
        case "sessions.list": payload = { sessions }; break;
        case "sessions.preview": payload = { previews: [] }; break;
        case "chat.history": payload = { messages: [] }; break;
        case "chat.send": localSends.push(params); payload = { status: "completed", runId: params.idempotencyKey }; break;
        case "status": payload = { sessions: { byAgent: [], recent: [] } }; break;
        case "config.get": payload = { config: { gateway: { reload: { mode: "hot" } } }, hash: "fixture" }; break;
        default: payload = {};
      }
      socket.send(JSON.stringify({ type: "res", id, ok: true, payload }));
    });
    socket.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "mobile-chat-fixture" } }));
  });
  return { localSends, remoteSends, settingsWrites };
}

async function installKeyboardViewport(page: Page) {
  await page.addInitScript(() => {
    const viewport = new EventTarget();
    let dimensions: { height: number; offsetTop: number; scale: number } | null = null;
    for (const key of ["height", "offsetTop", "scale"] as const) {
      Object.defineProperty(viewport, key, { get: () => (dimensions ?? { height: window.innerHeight, offsetTop: 0, scale: 1 })[key] });
    }
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    document.addEventListener("test-keyboard", (event) => {
      dimensions = (event as CustomEvent<NonNullable<typeof dimensions>>).detail;
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
    });
  });
}

test("keeps mobile local and remote chat Send controls above the keyboard and retains scoped drafts", async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    const { localSends, remoteSends, settingsWrites } = await mockChat(page);
    await installKeyboardViewport(page);
    await page.goto("/office");
    const launcher = page.getByRole("button", { name: "CHAT", exact: true });
    await page.getByRole("button", { name: "Open headquarters sidebar" }).tap();
    await expect(launcher).toBeHidden();
    await page.getByRole("button", { name: "Collapse headquarters sidebar" }).tap();
    await launcher.tap();
    const chat = page.getByTestId("office-chat-viewport");
    const roster = chat.getByRole("combobox", { name: "Chat agent" });
    const editor = chat.getByPlaceholder("type a message");
    const send = chat.getByRole("button", { name: "Send", exact: true });
    const close = chat.getByRole("button", { name: "Close chat", exact: true });
    await expect(roster.locator("option", { hasText: "Local Beta" })).toHaveCount(1);
    await roster.selectOption("local-a");
    await editor.fill("Private Alpha");
    await editor.press("End");
    await editor.press("Enter");
    await editor.pressSequentially("second line");
    await expect(editor).toHaveValue("Private Alpha\nsecond line");
    expect(localSends).toEqual([]);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent("test-keyboard", { detail: { height: 300, offsetTop: 40, scale: 1 } })));
    await expect(chat).toHaveAttribute("data-chat-compact", "true");
    for (const control of [editor, send, close]) {
      const box = await control.boundingBox();
      expect(box).toBeTruthy();
      expect(box!.y).toBeGreaterThanOrEqual(40);
      expect(box!.y + box!.height).toBeLessThanOrEqual(340);
    }
    await close.tap();
    await launcher.tap();
    await expect(editor).toHaveValue("Private Alpha\nsecond line");
    await roster.selectOption("local-b");
    await expect(editor).toHaveValue("");
    await editor.fill("Private Beta");

    await expect(roster.locator("option", { hasText: "Remote Alpha" })).toHaveCount(1);
    await roster.selectOption("remote:remote-a");
    const remoteEditor = chat.getByPlaceholder("Message the remote agent.");
    await expect(remoteEditor).toHaveValue("");
    await remoteEditor.fill("Private Remote");
    await remoteEditor.press("End");
    await remoteEditor.press("Enter");
    await remoteEditor.pressSequentially("remote line");
    await expect(remoteEditor).toHaveValue("Private Remote\nremote line");
    expect(remoteSends).toEqual([]);
    const remoteSendBox = await send.boundingBox();
    expect(remoteSendBox!.y + remoteSendBox!.height).toBeLessThanOrEqual(340);
    await close.tap();
    await launcher.tap();
    await expect(remoteEditor).toHaveValue("Private Remote\nremote line");
    await roster.selectOption("local-b");
    await expect(editor).toHaveValue("Private Beta");
    await roster.selectOption("local-a");
    await expect(editor).toHaveValue("Private Alpha\nsecond line");
    expect(settingsWrites.join("\n")).not.toContain("Private");
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("Private");
    await send.tap();
    await expect.poll(() => localSends).toEqual([expect.objectContaining({ sessionKey: "agent:local-a:main", message: expect.stringContaining("Private Alpha\nsecond line") })]);
    await roster.selectOption("remote:remote-a");
    await send.tap();
    await expect.poll(() => remoteSends).toEqual([expect.objectContaining({ agentId: "remote-a", message: "Private Remote\nremote line" })]);
  } finally {
    await context.close();
  }
});

test("preserves desktop Enter, Shift+Enter and IME behavior", async ({ page }) => {
  const { localSends } = await mockChat(page);
  await page.goto("/office");
  await page.getByRole("button", { name: "CHAT", exact: true }).click();
  const editor = page.getByPlaceholder("type a message");
  await editor.fill("Desktop composer");
  await editor.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
  await expect(editor).toHaveValue("Desktop composer");
  expect(localSends).toEqual([]);
  await editor.press("End");
  await editor.press("Shift+Enter");
  await expect(editor).toHaveValue("Desktop composer\n");
  await editor.press("Enter");
  await expect.poll(() => localSends).toHaveLength(1);
});
