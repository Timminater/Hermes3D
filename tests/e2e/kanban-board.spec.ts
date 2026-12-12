import { expect, test } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

test.skip(
  process.env.HERMES3D_E2E_GATEWAY !== "1",
  "Writes to the shared task store. Run against an isolated Studio state directory."
);

test.beforeEach(async ({ page }) => {
  await stubStudioRoute(page);
});

test("creates and edits a kanban card from HQ", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Open headquarters sidebar" }).click();
  await page.getByRole("tab", { name: "Kanban" }).click();
  await page.getByRole("button", { name: "New Task" }).click();

  const titleInput = page.getByLabel("Title");
  await expect(titleInput).toHaveValue("New task");
  await titleInput.fill("Create marketing website");
  await page.getByLabel("Description").fill("Landing page for the spring campaign.");
  await page.getByLabel("Status").selectOption("working");

  await expect(page.getByText("Create marketing website")).toBeVisible();
  await expect(titleInput).toHaveValue("Create marketing website");
  const deletion = page.waitForResponse((response) => response.url().endsWith("/api/task-store") &&
    response.request().method() === "DELETE" && response.ok());
  await page.getByRole("button", { name: "Delete Task" }).click();
  await deletion;
});

test("persists kanban cards to studio settings", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Open headquarters sidebar" }).click();
  await page.getByRole("tab", { name: "Kanban" }).click();
  await page.getByRole("button", { name: "New Task" }).click();
  const title = `Persistent task card ${Date.now()}`;
  const persistence = page.waitForRequest((req) => {
    if (!req.url().includes("/api/studio") || req.method() !== "PUT") {
      return false;
    }
    const payload = JSON.parse(req.postData() ?? "{}") as {
      taskBoard?: Record<string, { cards?: Array<{ title?: string }> }>;
    };
    const entries = Object.values(payload.taskBoard ?? {});
    return entries.some((entry) =>
      (entry.cards ?? []).some((card) => card.title === title)
    );
  });

  await page.getByLabel("Title").fill(title);
  await page.getByRole("button", { name: "Save task text" }).click();
  const request = await persistence;
  const payload = JSON.parse(request.postData() ?? "{}") as {
    taskBoard?: Record<string, { cards?: Array<{ title?: string }> }>;
  };
  expect(
    Object.values(payload.taskBoard ?? {}).some((entry) =>
      (entry.cards ?? []).some((card) => card.title === title)
    )
  ).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "Open headquarters sidebar" }).click();
  await page.getByRole("tab", { name: "Kanban" }).click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
});
