import { expect, test } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

test.beforeEach(async ({ page }) => {
  await stubStudioRoute(page);
});

test("office settings panel reflects current gateway state", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Studio settings" }).click();
  await expect(page.getByRole("button", { name: "Disconnect gateway" })).toBeDisabled();
  await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
  await expect(page.getByPlaceholder("ws://localhost:18789")).toHaveValue("ws://localhost:18789");
});
