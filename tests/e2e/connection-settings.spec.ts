import { expect, test } from "@playwright/test";
import { stubStudioRoute } from "./helpers/studioRoute";

test("voice reply settings persist and preview requires speech opt-in", async ({ page }) => {
  await stubStudioRoute(page);

  const previews: Array<Record<string, unknown>> = [];
  await page.route("**/api/office/voice/reply", (route) => {
    previews.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json: { error: "Preview fixture unavailable." } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Studio settings" }).click();
  const replies = page.getByRole("switch", { name: "Voice replies" });
  const boothSpeech = page.getByRole("switch", { name: "Booth speech" });
  const effects = page.getByRole("switch", { name: "Booth sound effects" });
  const provider = page.getByRole("combobox", { name: "Speech provider" });
  const preview = page.getByRole("button", { name: "Preview selected voice" });
  await expect(replies).toBeEnabled();
  await expect(replies).not.toBeChecked();
  await expect(boothSpeech).not.toBeChecked();
  await expect(effects).not.toBeChecked();
  await expect(provider).toHaveValue("local");

  await provider.selectOption("minimax");
  await page.getByRole("textbox", { name: "MiniMax voice ID" }).fill("fixture-voice");
  await page.getByRole("slider", { name: "Speech speed" }).press("End");
  await effects.click();
  await expect(preview).toBeDisabled();
  expect(previews).toHaveLength(0);

  await boothSpeech.click();
  await expect(replies).not.toBeChecked();
  await preview.click();
  await expect(page.getByText("Preview fixture unavailable.")).toBeVisible();
  expect(previews).toEqual([{ provider: "minimax", text: "Hi, how can I help you?", voiceId: "fixture-voice", speed: 1.2 }]);

  const savedReplies = page.waitForRequest((request) => {
    if (!request.url().includes("/api/studio") || request.method() !== "PUT") return false;
    const voiceReplies = request.postDataJSON().voiceReplies ?? {};
    return Object.values(voiceReplies).some((entry) => (entry as { enabled?: boolean })?.enabled === true);
  });
  await replies.click();
  const request = await savedReplies;
  await request.response();
  await page.reload();
  await page.getByRole("button", { name: "Studio settings" }).click();
  await expect(replies).toBeChecked();
  await expect(boothSpeech).toBeChecked();
  await expect(effects).toBeChecked();
  await expect(provider).toHaveValue("minimax");
  await expect(page.getByRole("textbox", { name: "MiniMax voice ID" })).toHaveValue("fixture-voice");
  await expect(page.getByRole("slider", { name: "Speech speed" })).toHaveValue("1.2");
});

test("on-device speech only lists and speaks installed voices", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "speechSynthesis", { value: {
      getVoices: () => [
        { voiceURI: "remote", name: "Remote voice", lang: "en-US", default: true, localService: false },
        { voiceURI: "device", name: "Installed voice", lang: "en-GB", default: false, localService: true },
      ],
      speak: (utterance: SpeechSynthesisUtterance) => {
        document.body.dataset.speechVoice = utterance.voice?.voiceURI;
        queueMicrotask(() => utterance.onend?.call(utterance, {} as SpeechSynthesisEvent));
      },
      cancel: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class {
      constructor(readonly text: string) {}
    } });
  });
  let cloudCalls = 0;
  await page.route("**/api/office/voice/reply", (route) => {
    cloudCalls += 1;
    return route.abort();
  });
  await stubStudioRoute(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Studio settings" }).click();
  await expect(page.getByRole("option", { name: "Installed voice (en-GB)" })).toBeAttached();
  await expect(page.getByRole("option", { name: /Remote voice/ })).toHaveCount(0);
  await page.getByRole("switch", { name: "Voice replies" }).click();
  await page.getByRole("button", { name: "Preview selected voice" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-speech-voice", "device");
  expect(cloudCalls).toBe(0);
});
