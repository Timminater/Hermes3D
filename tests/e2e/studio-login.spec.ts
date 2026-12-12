import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";

import { createAccessGate } from "../../server/access-gate";
import { applySecurityHeaders } from "../../server/request-security";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true });

test("signs into Studio using the native browser form", async ({ page }) => {
  const credential = "browser-fixture-access";
  const gate = createAccessGate({ token: credential });
  const server = createServer((req, res) => {
    applySecurityHeaders(req, res, { dev: false });
    if (gate.handleHttp(req, res)) return;
    res.end("Authenticated Studio");
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;
    await page.goto(origin + "/office");
    await expect(page).toHaveURL(origin + "/studio-login?next=%2Foffice");

    await page.getByRole("button", { name: "Nederlands" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "nl");
    await page.getByLabel("Toegangstoken voor Studio").fill("onjuist");
    await page.getByRole("button", { name: "Inloggen" }).click();
    await expect(page.getByRole("alert")).toHaveText("Ongeldig toegangstoken voor Studio.");
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.getByLabel("Studio access token").fill("wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Invalid Studio access token.");

    await page.getByLabel("Studio access token").fill(credential);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(origin + "/office");
    await expect(page.getByText("Authenticated Studio")).toBeVisible();

    const cookie = (await page.context().cookies()).find(({ name }) => name === "studio_access");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.value).not.toContain(credential);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
