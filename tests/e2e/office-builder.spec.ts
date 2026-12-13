import { expect, test } from "@playwright/test";

test("moves a desk in one edit and publishes the version that was saved", async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/office", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/office/publish", (route) => route.fulfill({ json: {} }));
  await page.goto("/office/map-builder");

  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const undo = page.getByRole("button", { name: "undo", exact: true });
  const publish = page.getByRole("button", { name: "Publish saved map" });
  await expect(undo).toBeDisabled();
  await expect(publish).toBeDisabled();

  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error("Missing builder canvas bounds");
  const zoom = Math.min(bounds.width / 1600, bounds.height / 900);
  // The desk is 64 px wide. Begin outside the old 32 px placeholder hitbox.
  const x = bounds.x + bounds.width / 2 + (285 - 800) * zoom;
  const y = bounds.y + bounds.height / 2 + (350 - 450) * zoom;
  const lighting = page.getByRole("checkbox", { name: "lighting" });
  await lighting.uncheck();
  await page.mouse.click(x, y);
  await expect(page.getByText("selected 1", { exact: true })).toBeVisible();
  await expect(undo).toBeDisabled();

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 96 * zoom, y, { steps: 6 });
  await page.mouse.up();
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(undo).toBeDisabled();
  await page.getByRole("button", { name: "redo", exact: true }).click();
  await page.getByRole("button", { name: "rotate selected" }).click();
  await page.getByRole("button", { name: "flip selected x" }).click();

  const saved = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/api/office"));
  await page.getByRole("button", { name: "save version" }).click();
  const payload = (await saved).postDataJSON();
  expect(payload.map.objects.find((object: { id: string }) => object.id === "desk_a"))
    .toMatchObject({ x: 352, y: 352, rotation: 90, flipX: true });
  expect(payload.map.officeVersionId).toBe(payload.versionId);

  const published = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/api/office/publish"));
  await publish.click();
  expect((await published).postDataJSON().officeVersionId).toBe(payload.versionId);
  await expect(page.getByRole("status")).toHaveText("published");
  expect(errors).toEqual([]);
});
