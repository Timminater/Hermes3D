import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AnalyticsPanel } from "@/features/office/components/panels/AnalyticsPanel";
import { t } from "@/i18n";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";

const gatewayUrl = "ws://fixture.invalid";
const originalLang = document.documentElement.lang;

afterEach(() => {
  cleanup();
  document.documentElement.lang = originalLang;
});

async function openAnalytics(lang: "en" | "nl") {
  document.documentElement.lang = lang;
  const schedulePatch = vi.fn();
  const settingsCoordinator = {
    loadSettings: vi.fn().mockResolvedValue(null),
    schedulePatch,
  } as unknown as StudioSettingsCoordinator;
  render(
    <AnalyticsPanel
      client={{} as GatewayClient}
      status="disconnected"
      agents={[]}
      runLog={[]}
      gatewayUrl={gatewayUrl}
      settingsCoordinator={settingsCoordinator}
      onSelectAgent={vi.fn()}
    />,
  );
  await screen.findByText(t("Budgets are within threshold."));
  return schedulePatch;
}

it.each([
  { lang: "en", separator: "." },
  { lang: "nl", separator: "," },
] as const)("saves a decimal amount in $lang while preserving the editing draft", async ({ lang, separator }) => {
  const schedulePatch = await openAnalytics(lang);
  const field = screen.getByRole("textbox", { name: t("Daily USD") });

  fireEvent.change(field, { target: { value: "12" } });
  fireEvent.change(field, { target: { value: `12${separator}` } });
  expect(field).toHaveValue(`12${separator}`);
  fireEvent.change(field, { target: { value: `12${separator}50` } });
  expect(field).toHaveValue(`12${separator}50`);
  expect(schedulePatch).toHaveBeenLastCalledWith({
    analytics: {
      [gatewayUrl]: { budgets: expect.objectContaining({ dailySpendLimitUsd: 12.5 }) },
    },
  }, 150);
  fireEvent.blur(field);
  expect(field).toHaveValue(`12${separator}5`);
});

it("keeps the existing budget for invalid edits and clears an empty field on blur", async () => {
  const schedulePatch = await openAnalytics("nl");
  const field = screen.getByRole("textbox", { name: t("Daily USD") });
  fireEvent.change(field, { target: { value: "20" } });
  fireEvent.blur(field);
  schedulePatch.mockClear();

  fireEvent.change(field, { target: { value: "12,5,0" } });
  fireEvent.blur(field);
  expect(field).toHaveValue("20");
  expect(schedulePatch).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: "" } });
  expect(schedulePatch).not.toHaveBeenCalled();
  fireEvent.blur(field);
  expect(schedulePatch).toHaveBeenLastCalledWith({
    analytics: {
      [gatewayUrl]: { budgets: expect.objectContaining({ dailySpendLimitUsd: null }) },
    },
  }, 150);
});
