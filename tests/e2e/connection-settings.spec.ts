import { expect, test } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

test("voice reply settings persist to the studio settings API", async ({ page }) => {
  await stubStudioRoute(page);

  const sampleBytes = 160;
  const silence = Buffer.alloc(44 + sampleBytes);
  silence.write("RIFF", 0);
  silence.writeUInt32LE(36 + sampleBytes, 4);
  silence.write("WAVEfmt ", 8);
  silence.writeUInt32LE(16, 16);
  silence.writeUInt16LE(1, 20);
  silence.writeUInt16LE(1, 22);
  silence.writeUInt32LE(8_000, 24);
  silence.writeUInt32LE(16_000, 28);
  silence.writeUInt16LE(2, 32);
  silence.writeUInt16LE(16, 34);
  silence.write("data", 36);
  silence.writeUInt32LE(sampleBytes, 40);
  let previewRequests = 0;
  await page.route("**/api/office/voice/reply", (route) => {
    previewRequests += 1;
    return route.fulfill({ contentType: "audio/wav", body: silence });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Studio settings" }).click();
  await expect(page.getByRole("switch", { name: "Voice replies" })).toBeVisible();
  await page.waitForFunction(() => {
    const element = document.querySelector('[aria-label="Voice replies"]');
    return element instanceof HTMLButtonElement && !element.disabled;
  });

  await expect(page.getByRole("switch", { name: "Voice replies" })).not.toBeChecked();
  await page.getByRole("button", { name: /Rachel/ }).click();
  expect(previewRequests).toBe(0);
  const preview = page.waitForRequest("**/api/office/voice/reply");
  await page.getByRole("button", { name: "Preview selected voice" }).click();
  await preview;
  await expect.poll(() => previewRequests).toBe(1);

  const requestPromise = page.waitForRequest((req) => {
    if (!req.url().includes("/api/studio") || req.method() !== "PUT") {
      return false;
    }
    const payload = JSON.parse(req.postData() ?? "{}") as Record<string, unknown>;
    const voiceReplies = (payload.voiceReplies ?? {}) as Record<string, { enabled?: boolean }>;
    return Object.values(voiceReplies).some((entry) => entry.enabled === true);
  });
  await page.getByRole("switch", { name: "Voice replies" }).click();
  const request = await requestPromise;

  const payload = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
  const voiceReplies = (payload.voiceReplies ?? {}) as Record<string, { enabled?: boolean }>;
  expect(Object.keys(voiceReplies).length).toBeGreaterThan(0);
  expect(Object.values(voiceReplies).some((entry) => entry.enabled === true)).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "Studio settings" }).click();
  await expect(page.getByRole("switch", { name: "Voice replies" })).toBeChecked();
});
