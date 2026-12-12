import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentState } from "@/features/agents/state/store";
import { PlaybooksPanel } from "@/features/office/components/panels/PlaybooksPanel";
import type { OfficeStandupController } from "@/features/office/hooks/useOfficeStandupController";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";

const agents = [
  { agentId: "default", name: "Launch profile", sessionKey: "agent:default:main" },
  { agentId: "research", name: "Research profile", sessionKey: "agent:research:stored-session" },
] as AgentState[];
const standup: OfficeStandupController = {
  config: null, meeting: null, loading: false, saving: false, error: null,
  saveConfig: vi.fn(), updateManualEntry: vi.fn(), startMeeting: vi.fn(), reportArrivals: vi.fn(),
  openBoardByDefault: false, refreshMeeting: vi.fn(),
};

afterEach(cleanup);

const openTemplate = (adapterType: "hermes-agent" | "hermes", methods: string[], status: GatewayStatus) => {
  const call = vi.fn(async (method: string) => method === "cron.list" ? { jobs: [] } : { id: "new" });
  const client = {
    call,
    getLastHello: () => ({ adapterType, nativeOperationScope: "fixture-backend", features: { methods } }),
  } as unknown as GatewayClient;
  render(<PlaybooksPanel client={client} status={status} agents={agents} standup={standup} />);
  fireEvent.click(screen.getByRole("button", { name: /daily morning briefing/i }));
  fireEvent.change(screen.getAllByRole("combobox").at(-1)!, { target: { value: "research" } });
  return { call, launch: screen.getByRole("button", { name: /launch playbook/i }) };
};

describe("Office Playbooks creation", () => {
  it("launches an isolated cron job for the selected non-default native profile", async () => {
    const { call, launch } = openTemplate("hermes-agent", ["cron.list", "cron.add"], "connected");
    fireEvent.click(launch);
    expect(await screen.findByText('Created "Daily Morning Briefing".')).toBeInTheDocument();
    const create = call.mock.calls.find(([method]) => method === "cron.add");
    expect(create).toEqual(["cron.add", {
      agentId: "research", name: "Daily Morning Briefing", enabled: true,
      sessionTarget: "isolated", wakeMode: "now", schedule: { kind: "cron", expr: "0 9 * * *" },
      payload: { kind: "agentTurn", message: expect.stringContaining("morning briefing") },
      idempotencyKey: expect.any(String),
    }]);
  });

  it("keeps existing standalone playbook session routing", async () => {
    const { call, launch } = openTemplate("hermes", [], "connected");
    fireEvent.click(launch);
    await waitFor(() => expect(call).toHaveBeenCalledWith("cron.add", expect.objectContaining({
      agentId: "research", sessionTarget: "main", sessionKey: "agent:research:stored-session",
      payload: expect.objectContaining({ thinking: "high" }),
    })));
  });

  it("disables creation while disconnected or when the native backend exposes only listing", () => {
    const { launch, call } = openTemplate("hermes-agent", ["cron.list"], "connected");
    expect(launch).toBeDisabled();
    expect(screen.getByText("Playbook creation is unavailable on this connection.")).toBeInTheDocument();
    expect(call.mock.calls.some(([method]) => method === "cron.add")).toBe(false);
    cleanup();
    const disconnected = openTemplate("hermes-agent", ["cron.list", "cron.add"], "connecting");
    expect(disconnected.launch).toBeDisabled();
    expect(screen.getByText("Connect to a runtime to manage playbooks.")).toBeInTheDocument();
    expect(screen.queryByText("No active playbooks yet.")).toBeNull();
    expect(disconnected.call).not.toHaveBeenCalled();
  });
});
