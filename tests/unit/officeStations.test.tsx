import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StationsPanel } from "@/features/office/components/panels/StationsPanel";
import { resolveStationFurniture } from "@/lib/office/stations";
import { GithubImmersiveScreen } from "@/features/office/screens/GithubImmersiveScreen";
import { StationSimulationPrompt } from "@/features/retro-office/overlays/StationSimulationPrompt";

vi.mock("@/features/agents/components/RunningAvatarLoader", () => ({ RunningAvatarLoader: () => null }));
vi.mock("@/features/office/screens/github/FileDiffModal", () => ({ FileDiffModal: () => null }));
vi.mock("@/features/office/screens/github/useBrowserPreview", () => ({ useBrowserPreview: () => ({ loading: false }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("exposes each 3D workstation from the pixel office and controls room audio separately", () => {
  const onOpen = vi.fn();
  const onAudioChange = vi.fn();
  render(<StationsPanel is3d={false} onOpen={onOpen} error={null} audio={{ enabled: false, volume: 0.45 }} onAudioChange={onAudioChange} />);
  for (const [label, id] of [["GitHub terminal", "github"], ["QA lab", "qa"], ["Phone booth", "phone"], ["Messaging booth", "sms"]]) {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`Open ${label} in 3D`, "i") }));
    expect(onOpen).toHaveBeenLastCalledWith(id);
  }
  expect(screen.getByRole("switch", { name: "Room sound effects" })).not.toBeChecked();
  fireEvent.click(screen.getByRole("switch", { name: "Room sound effects" }));
  expect(onAudioChange).toHaveBeenLastCalledWith({ enabled: true });
  fireEvent.change(screen.getByRole("slider", { name: "Room volume" }), { target: { value: "23" } });
  expect(onAudioChange).toHaveBeenLastCalledWith({ volume: 0.23 });
});

it("requires a deliberate load before the HQ shortcut contacts GitHub", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({
    ready: true, reviewRequests: [], currentRepoPullRequests: [], authoredPullRequests: [],
  }), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  render(<GithubImmersiveScreen agentName={null} loadOnOpen={false} />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Load GitHub" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/office/github", { cache: "no-store" }));
});

it.each(["phone", "sms"] as const)("asks for intentional start of the %s simulation", (kind) => {
  const onStart = vi.fn();
  render(<StationSimulationPrompt kind={kind} onStart={onStart} />);
  expect(onStart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Start simulation" }));
  expect(onStart).toHaveBeenCalledOnce();
});

it("waits for shared furniture before opening a station and uses the hydrated item UID", () => {
  const initial = [{ _uid: "local-default", type: "server_terminal", x: 100, y: 120 }];
  const saved = [{ _uid: "workspace-terminal", type: "server_terminal", x: 635, y: 490 }];

  expect(resolveStationFurniture("github", initial, "loading")).toEqual({ kind: "pending" });
  expect(resolveStationFurniture("github", saved, "ready")).toEqual({
    kind: "ready",
    uid: "workspace-terminal",
  });
  expect(resolveStationFurniture("github", [], "ready")).toMatchObject({
    kind: "error",
    message: expect.stringContaining("missing"),
  });
});

it("reports a shared furniture load failure and opens a ready local station immediately", () => {
  const local = [{ _uid: "courtyard-phone", type: "phone_booth", x: 1096, y: 123 }];
  expect(resolveStationFurniture("phone", local, "unavailable")).toMatchObject({
    kind: "error",
    message: expect.stringContaining("Retry"),
  });
  expect(resolveStationFurniture("phone", local, "ready")).toEqual({
    kind: "ready",
    uid: "courtyard-phone",
  });
});
