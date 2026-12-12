import { expect, test } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

test("switches the 3D office theme in place and restores it after reload", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 900, height: 650 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("hermes-office-render-mode-v1", "3d");
    localStorage.setItem("hermes-office-graphics-quality-v1", "low");
  });
  await page.route("https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@*/**", (route) => route.abort());
  await stubStudioRoute(page);
  await page.route("**/api/office/preferences", (route) => route.fulfill({
    json: { preferences: { revision: 0, furnitureRevision: 0, onboardingCompleted: true, furniture: null } },
  }));
  await page.goto("/office");

  const scene = page.getByTestId("office-3d-scene");
  const canvas = scene.locator("canvas");
  const settings = page.getByRole("button", { name: "Studio settings" });
  const close = page.getByRole("button", { name: "Close studio settings" });
  const theme = page.getByRole("combobox", { name: "3D office theme" });

  await expect(scene).toHaveAttribute("data-office-theme", "classic", { timeout: 40_000 });
  const originalCanvas = await canvas.elementHandle();
  await settings.click();
  await expect(theme).toHaveValue("classic");
  await theme.selectOption("forest-lodge");
  await expect(scene).toHaveAttribute("data-office-theme", "forest-lodge");
  expect(await canvas.evaluate((current, original) => current === original, originalCanvas)).toBe(true);
  await close.click();
  await page.getByTitle("Front desk", { exact: true }).click();
  await page.getByTitle("Edit office", { exact: true }).click();
  await expect(page.getByTitle("Done editing", { exact: true })).toBeVisible();
  await page.getByTitle("Done editing", { exact: true }).click();

  await page.reload();
  await expect(scene).toHaveAttribute("data-office-theme", "forest-lodge", { timeout: 40_000 });
  await settings.click();
  await expect(theme).toHaveValue("forest-lodge");
  await theme.selectOption("classic");
  await expect(scene).toHaveAttribute("data-office-theme", "classic");
});
