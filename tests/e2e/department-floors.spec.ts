import { expect, test } from "@playwright/test";

test.use({ locale: "nl-NL" });

test("switches the same live office between the ground floor and the department floors", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 430, height: 760 });
  const gateway = "http://localhost:9119";
  const savedAssignments = { "saved-hq-desk": "ada", "office-room:lead:support:desk:1": "sam" };
  const roster = [{ id: "ada", identity: { name: "Ada" } }, { id: "sam", identity: { name: "Sam" } }];
  const preferences = { revision: 4, furnitureRevision: 3, onboardingCompleted: true, furniture: [
    { _uid: "saved-hq-desk", type: "desk_cubicle", x: 360, y: 180 },
  ] };
  const writes: string[] = [];
  let connected = 0;
  await page.addInitScript(() => {
    localStorage.setItem("hermes-office-render-mode-v1", "3d");
    localStorage.setItem("hermes-office-graphics-quality-v1", "low");
    window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 80);
    window.cancelAnimationFrame = (handle) => window.clearTimeout(handle);
  });
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => {
    const file = route.request().url().split("/").at(-1);
    const fixture = file?.endsWith(".woff") ? "noto-sans-latin.woff" : file;
    return fixture === "0-ff.json" || fixture === "latin.json" || fixture === "noto-sans-latin.woff"
      ? route.fulfill({ path: `tests/fixtures/office-benchmark-fonts/${fixture}`, headers: { "Access-Control-Allow-Origin": "*" } })
      : route.abort();
  });
  await page.route("**/api/studio", (route) => {
    if (route.request().method() === "PUT") {
      const patch = route.request().postDataJSON();
      if ("deskAssignments" in patch || "deskAllocations" in patch || "organizations" in patch) writes.push("studio");
    }
    return route.fulfill({ json: { settings: {
      version: 1, gateway: { url: gateway, token: "", adapterType: "hermes-agent" }, avatars: {}, focused: {},
      organizations: { [gateway]: {
        revision: 1, departments: [
          { id: "engineering", name: "Ontwikkeling", leadId: null },
          { id: "support", name: "Ondersteuning", leadId: "sam" },
          ...Array.from({ length: 12 }, (_, index) => {
            const number = String(index + 1).padStart(2, "0");
            return { id: `team-${number}`, name: `Team ${number}`, leadId: null };
          }),
        ], members: [
          { agentId: "ada", departmentId: "engineering", role: "", managerId: null },
          { agentId: "sam", departmentId: "support", role: "", managerId: null },
        ],
      } },
      deskAssignments: { [gateway]: savedAssignments },
    } } });
  });
  await page.route("**/api/office/preferences", (route) => {
    if (route.request().method() !== "GET") writes.push("layout");
    return route.fulfill({ json: { preferences } });
  });
  await page.routeWebSocket("**/api/gateway/ws", (socket) => {
    socket.onMessage((data) => {
      const { id, method } = JSON.parse(String(data));
      if (method === "connect") connected += 1;
      const replies: Record<string, unknown> = {
        connect: { type: "hello-ok", protocol: 3, adapterType: "hermes-agent", features: { methods: ["agents.list", "sessions.list"] } },
        "agents.list": { defaultId: "ada", mainKey: "main", agents: roster },
        "sessions.list": { sessions: [] },
      };
      socket.send(JSON.stringify({ type: "res", id, ok: true, payload: replies[method] ?? {} }));
    });
    socket.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "floors" } }));
  });
  await page.goto("/office");
  await expect(page.getByTestId("office-3d-scene")).toBeVisible({ timeout: 40_000 });
  await page.getByRole("button", { name: "Studio-instellingen" }).press("Enter");
  await page.getByRole("combobox", { name: "Indeling van het 3D-kantoor" }).selectOption({ label: "Afdelingsverdiepingen" });
  const rail = page.getByRole("navigation", { name: "Verdieping" });
  const menuButton = page.getByRole("button", { name: "Liftmenu openen" });
  const menu = page.getByRole("dialog", { name: "Verdieping" });
  const ground = menu.getByRole("button", { name: "0 · Begane grond" });
  const engineering = menu.getByRole("button", { name: "1 · Ontwikkeling (1)" });
  const support = menu.getByRole("button", { name: "2 · Ondersteuning (1)" });
  await expect(menuButton).toBeVisible();
  await expect(rail).toBeHidden();
  await expect(menu).toBeHidden();
  expect((await menuButton.boundingBox())?.y).toBeLessThan(110);
  await menuButton.click();
  await expect(ground).toHaveAttribute("aria-current", "location");
  await expect(engineering.getByText("Ontwikkeling", { exact: true })).toBeVisible();
  await menu.getByRole("button", { name: "14 · Team 12 (0)" }).scrollIntoViewIfNeeded();
  await expect(ground).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();
  await menuButton.click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeHidden();
  await expect(rail.getByText("Ontwikkeling", { exact: true })).toBeVisible();
  expect((await rail.boundingBox())?.x).toBeLessThan(20);
  await page.setViewportSize({ width: 430, height: 760 });
  await expect(rail).toBeHidden();
  await expect(page.getByTestId("office-3d-scene")).toHaveAttribute("data-office-layout", "floors");

  await menuButton.click();
  await engineering.press("Enter");
  await expect(menu).toBeHidden();
  const upper = page.getByTestId("department-floor-3d");
  await expect(upper).toHaveAttribute("data-department-floor", "office-room:department:engineering");
  await expect(upper.getByRole("button", { name: "Ada" })).toBeVisible();
  await expect(upper.getByRole("button", { name: "Sam" })).toHaveCount(0);
  await expect(page.getByTestId("office-3d-scene")).toHaveCount(0);
  await menuButton.click();
  await expect(engineering).toHaveAttribute("aria-current", "location");
  await support.click();
  await expect(menu).toBeHidden();
  await expect(upper.getByRole("button", { name: "Sam" })).toBeVisible();
  await expect(upper.getByRole("button", { name: "Ada" })).toHaveCount(0);
  await upper.getByRole("button", { name: "Sam" }).click();
  const chat = page.getByTestId("office-chat-viewport");
  await expect(chat.getByRole("combobox", { name: "Chatagent" })).toHaveValue("sam");
  await expect(chat.getByRole("option", { name: "Ada" })).toBeAttached();
  await chat.getByRole("button", { name: "Chat sluiten" }).click();
  await page.getByTitle("Naar het 2D-kantoor").click();
  await expect(page.locator('[data-department-floor="office-room:department:support"] canvas')).toBeVisible();
  await menuButton.click();
  await expect(support).toHaveAttribute("aria-current", "location");
  await ground.click();
  await expect(menu).toBeHidden();
  await expect(page.locator('[data-office-layout="floors"] canvas')).toBeVisible();
  await expect(page.locator("[data-department-floor]")).toHaveCount(0);
  await menuButton.click();
  await expect(ground).toHaveAttribute("aria-current", "location");
  await menu.getByRole("button", { name: "Liftmenu sluiten" }).click();
  expect(connected).toBe(1);
  expect(writes).toEqual([]);
});
