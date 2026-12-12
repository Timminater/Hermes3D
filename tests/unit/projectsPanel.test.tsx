import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ProjectsPanel } from "@/features/office/components/panels/ProjectsPanel";
import { useOfficeProject } from "@/features/office/hooks/useOfficeProject";
import { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import { defaultStudioSettings, mergeStudioSettings, sanitizeStudioSettings } from "@/lib/studio/settings";

const gateway = "ws://test-gateway.invalid";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("selects and clears a validated project and displays only a confirmed repository link", async () => {
  let settings = defaultStudioSettings();
  let acceptSave = false;
  let correctRepo = false;
  const updateSettings = vi.fn(async (patch) => {
    if (acceptSave) settings = mergeStudioSettings(settings, patch);
    return { settings: sanitizeStudioSettings(settings) };
  });
  const coordinator = new StudioSettingsCoordinator({
    fetchSettings: async () => ({ settings: sanitizeStudioSettings(settings) }),
    updateSettings,
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    ready: true, currentRepoSlug: correctRepo ? "owner/repo" : "elsewhere/repo",
    currentRepoPullRequests: [], reviewRequests: [], authoredPullRequests: [],
  })));
  function Harness() {
    const preference = useOfficeProject(gateway, coordinator);
    return <ProjectsPanel key={String(preference.ready)} preference={preference} tasks={[]} tasksLoading={false} tasksError={null} onOpenTask={() => {}} />;
  }
  render(<Harness />);
  await screen.findByText("All projects");
  const input = screen.getByRole("textbox", { name: "Active GitHub project" });
  const submit = screen.getByRole("button", { name: "Set project" });
  fireEvent.change(input, { target: { value: "https://github.com/owner/repo" } });
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent("Enter a GitHub repository as owner/repo.");
  expect(updateSettings).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: "Owner/Repo" } });
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent("Studio could not confirm the project change.");
  expect(updateSettings).toHaveBeenLastCalledWith({ office: { [gateway]: { activeProject: "owner/repo" } } });
  expect(screen.queryByRole("link", { name: "Pull requests" })).toBeNull();

  acceptSave = true;
  fireEvent.click(submit);
  await screen.findByText("Active · owner/repo");
  await screen.findByText("GitHub · GitHub did not confirm the active repository.");
  expect(screen.queryByRole("link", { name: "Pull requests" })).toBeNull();
  correctRepo = true;
  fireEvent.click(screen.getByRole("button", { name: "Refresh GitHub sources" }));
  expect(await screen.findByRole("link", { name: "Pull requests" })).toHaveAttribute("href", "https://github.com/owner/repo/pulls");
  fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
  await screen.findByText("All projects");
  expect(screen.queryByRole("link", { name: "Pull requests" })).toBeNull();
});
