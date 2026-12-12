import { expect, test } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

test("isolates server-rendered locale between simultaneous requests and honors an explicit choice", async ({ request }) => {
  const cases = [
    { browser: "nl-BE,nl;q=0.9", cookie: "", language: "nl", title: "Aanmelden bij Spotify afronden" },
    { browser: "nl-NL", cookie: "hermes3d-language=en", language: "en", title: "Finishing Spotify sign-in" },
    { browser: "en-GB", cookie: "hermes3d-language=nl", language: "nl", title: "Aanmelden bij Spotify afronden" },
    { browser: "de-DE", cookie: "hermes3d-language=invalid", language: "en", title: "Finishing Spotify sign-in" },
  ];
  await Promise.all(cases.map(async ({ browser, cookie, language, title }) => {
    const response = await request.get("/spotify/callback", { headers: { "Accept-Language": browser, Cookie: cookie } });
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).toContain(`<html lang="${language}"`);
    expect(html).toContain(`>${title}</h1>`);
  }));
});

test.describe("Dutch Studio", () => {
  test.use({ locale: "nl-NL", viewport: { width: 390, height: 844 } });

  test("opens mobile settings in Dutch, switches to English and remembers the preference", async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && /hydration|didn't match|server rendered HTML/i.test(message.text())) errors.push(message.text());
    });
    await page.addInitScript(() => localStorage.setItem("hermes-office-render-mode-v1", "2d"));
    await stubStudioRoute(page);
    await page.routeWebSocket("**/api/gateway/ws", (socket) => socket.close({ code: 1012, reason: "offline fixture" }));
    await page.route("**/api/office/preferences", (route) => route.fulfill({ json: {
      preferences: { revision: 1, furnitureRevision: 1, furniture: [], onboardingCompleted: true },
    } }));
    await page.goto("/office");
    await expect(page.locator("html")).toHaveAttribute("lang", "nl");
    await page.getByTitle("Studio-instellingen", { exact: true }).click();
    const settings = page.getByText("Pas de titel boven in je kantoor aan.", { exact: true });
    await expect(settings).toBeVisible();
    const select = page.getByRole("combobox", { name: "Taal", exact: true });
    await expect(select).toHaveValue("nl");
    await select.selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 20_000 });
    await page.getByTitle("Studio settings", { exact: true }).click();
    await expect(page.getByRole("combobox", { name: "Language", exact: true })).toHaveValue("en");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.getByTitle("Studio settings", { exact: true }).click();
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("nl");
    await expect(page.locator("html")).toHaveAttribute("lang", "nl", { timeout: 20_000 });
    await expect(page.getByTitle("Studio-instellingen", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
