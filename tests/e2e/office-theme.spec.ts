import { expect, test, type Page } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

async function openOffice(page: Page, path = "/office", renderMode = "3d") {
  await page.setViewportSize({ width: 440, height: 400 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((mode) => {
    localStorage.setItem("hermes-office-render-mode-v1", mode);
    localStorage.setItem("hermes-office-graphics-quality-v1", "low");
    // Keep input responsive when Chromium renders the office in software.
    window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 100);
    window.cancelAnimationFrame = (handle) => window.clearTimeout(handle);
  }, renderMode);
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => route.abort());
  await stubStudioRoute(page);
  await page.routeWebSocket("**/api/gateway/ws", (route) => route.close({ code: 1012, reason: "offline fixture" }));
  const preferences = { revision: 1, furnitureRevision: 1, onboardingCompleted: true, furniture: [] };
  await page.route("**/api/office/preferences", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ preferences }),
  }));
  const preferencesResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/office/preferences") && response.request().method() === "GET",
  );
  await page.goto(path);
  expect(await (await preferencesResponse).json()).toEqual({ preferences });
}

test("builder opens the live office editor without replacing the renderer preference", async ({ page }) => {
  test.setTimeout(120_000);
  await openOffice(page, "/office/builder", "2d");
  await expect(page).toHaveURL(/\/office\?edit=1$/);
  await expect(page.getByTestId("office-3d-scene")).toBeVisible({ timeout: 40_000 });
  const done = page.getByTitle("Done editing");
  await expect(done).toBeEnabled();
  await expect(page.getByText("Edit Mode", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("hermes-office-render-mode-v1"))).toBe("2d");
  await done.press("Enter");
  await expect(page).toHaveURL(/\/office$/);
  await expect(page.getByTitle("Edit office")).toBeVisible();
});

test("switches the 3D office theme in place and restores it after reload", async ({ page }) => {
  test.setTimeout(240_000);
  await openOffice(page);
  const scene = page.getByTestId("office-3d-scene");
  const canvas = scene.locator("canvas");
  const settings = page.getByRole("button", { name: "Studio settings" });
  const close = page.getByRole("button", { name: "Close studio settings" });
  const theme = page.getByRole("combobox", { name: "3D office theme" });

  await expect(scene).toHaveAttribute("data-office-theme", "classic", { timeout: 40_000 });
  const originalCanvas = await canvas.elementHandle();
  await settings.press("Enter", { timeout: 20_000 });
  await expect(theme).toHaveValue("classic");
  await theme.selectOption("forest-lodge", { timeout: 20_000 });
  await expect(scene).toHaveAttribute("data-office-theme", "forest-lodge", { timeout: 15_000 });
  expect(await canvas.evaluate((current, original) => current === original, originalCanvas)).toBe(true);
  await close.press("Enter", { timeout: 20_000 });
  await page.getByTitle("Front desk", { exact: true }).press("Enter", { timeout: 20_000 });
  const edit = page.getByTitle("Edit office", { exact: true });
  await expect(edit).toBeEnabled({ timeout: 20_000 });
  await edit.press("Enter", { timeout: 20_000 });
  const done = page.getByTitle("Done editing", { exact: true });
  await expect(done).toBeVisible({ timeout: 15_000 });
  await done.press("Enter", { timeout: 20_000 });

  await page.reload();
  await expect(scene).toHaveAttribute("data-office-theme", "forest-lodge", { timeout: 40_000 });
  await settings.press("Enter", { timeout: 20_000 });
  await expect(theme).toHaveValue("forest-lodge");
  await theme.selectOption("classic", { timeout: 20_000 });
  await expect(scene).toHaveAttribute("data-office-theme", "classic", { timeout: 15_000 });
});

test("keeps renderer switching and event diagnostics out of the 3D office controls", async ({ page }) => {
  test.setTimeout(120_000);
  await openOffice(page);
  await expect(page.getByTestId("office-3d-scene")).toBeVisible({ timeout: 40_000 });
  const eventConsole = page.getByText("Agent Event Console", { exact: true });
  const copyJson = page.getByRole("button", { name: "Copy JSON" });
  await expect(page.getByTitle("Switch to the 2D pixel office")).toHaveCount(0);
  await expect(eventConsole).toBeHidden();

  await page.getByRole("button", { name: "Open headquarters sidebar" }).press("Enter");
  await page.getByRole("tab", { name: "Health", exact: true }).press("Enter");
  await expect(eventConsole).toBeVisible();
  await expect(copyJson).toBeHidden();
  await eventConsole.press("Enter");
  await expect(copyJson).toBeVisible();
  await page.getByRole("button", { name: "Collapse headquarters sidebar" }).press("Enter");

  await page.getByRole("button", { name: "Studio settings" }).press("Enter");
  await page.getByRole("button", { name: /2D pixel/ }).press("Enter");
  await expect(page.getByTitle("Switch to the 3D office")).toBeVisible({ timeout: 20_000 });
});

test.describe("Dutch 3D office", () => {
  test.use({ locale: "nl-NL" });

  test("uses Dutch controls while preserving layout identifiers", async ({ page }) => {
    test.setTimeout(120_000);
    await openOffice(page);
    const scene = page.getByTestId("office-3d-scene");
    await expect(scene).toHaveAttribute("data-office-layout", "standard", { timeout: 40_000 });
    await page.getByRole("button", { name: "Studio-instellingen" }).press("Enter", { timeout: 20_000 });
    const theme = page.getByRole("combobox", { name: "Thema van het 3D-kantoor" });
    await expect(theme).toHaveValue("classic");
    const layout = page.getByRole("combobox", { name: "Indeling van het 3D-kantoor" });
    await layout.selectOption({ label: "Binnenplaats" }, { timeout: 20_000 });
    await expect(scene).toHaveAttribute("data-office-layout", "courtyard", { timeout: 20_000 });
  });
});
