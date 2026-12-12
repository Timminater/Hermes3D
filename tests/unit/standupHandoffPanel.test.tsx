import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { StandupHandoffPanel } from "@/features/office/components/panels/StandupHandoffPanel";
import { GatewayClient } from "@/lib/gateway/GatewayClient";
import type { StandupMeeting } from "@/lib/office/standup/types";

afterEach(() => vi.unstubAllGlobals());

it("requires a titled operator action and confirms it in the completed stand-up view", async () => {
  const client = new GatewayClient();
  const scope = "a".repeat(64);
  const handoff = {
    meetingId: "standup", sourceId: "backend-profile:blocker-1", profileId: "backend-profile",
    board: "product", backendScope: scope, title: "Repair the integration fixture",
    description: "Integration tests failed.", idempotencyKey: "standup_stable_fixture", taskId: null,
  };
  vi.spyOn(client, "getLastHello").mockReturnValue({
    type: "hello-ok", protocol: 3, adapterType: "hermes-agent", nativeOperationScope: scope,
    features: { methods: ["tasks.list", "tasks.create", "agents.list"] },
  });
  const call = vi.spyOn(client, "call").mockImplementation(async (method) => {
    if (method === "tasks.list") return { board: "product", tasks: [] };
    if (method === "agents.list") return { agents: [{ id: "backend-profile" }] };
    if (method === "tasks.create") return { id: "kanban:product:t_real_task", assignedAgentId: "backend-profile" };
    throw new Error(`Unexpected fixture method ${method}`);
  });
  vi.stubGlobal("fetch", vi.fn(async (_input, options) => {
    if (options.method === "POST") return Response.json({ handoff });
    if (options.method === "PATCH") return Response.json({ handoff: { ...handoff, taskId: "kanban:product:t_real_task" } });
    return Response.json({ handoffs: [] });
  }));
  const meeting: StandupMeeting = {
    id: "standup", trigger: "manual", phase: "complete", scheduledFor: null,
    handoffGatewayKey: scope, startedAt: "2026-12-12T09:00:00Z", updatedAt: "2026-12-12T09:00:00Z",
    completedAt: "2026-12-12T09:00:00Z", currentSpeakerAgentId: null, speakerStartedAt: null,
    speakerDurationMs: 2000, participantOrder: ["backend-profile"], arrivedAgentIds: ["backend-profile"],
    cards: [{
      agentId: "backend-profile", agentName: "Agent Name", currentTask: "Preparing release",
      blockers: ["Integration tests failed."], speech: "", recentCommits: [], activeTickets: [], manualNotes: [], sourceStates: [],
    }],
  };
  render(<StandupHandoffPanel meeting={meeting} gatewayUrl="ws://fixture.invalid" client={client} status="connected" />);
  await screen.findByText("Board · product. New tasks enter the inbox for triage.");
  const create = screen.getByRole("button", { name: "Create Kanban task" });
  expect(create).toBeDisabled();
  expect(call.mock.calls.every(([method]) => method !== "tasks.create")).toBe(true);

  fireEvent.change(screen.getByLabelText("Stand-up source"), { target: { value: handoff.sourceId } });
  expect(screen.getByText("Integration tests failed.")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Action title"), { target: { value: handoff.title } });
  fireEvent.click(create);

  await waitFor(() => expect(call).toHaveBeenCalledWith("tasks.create", expect.objectContaining({
    title: handoff.title, assignedAgentId: "backend-profile", status: "inbox",
    board: "product", idempotencyKey: handoff.idempotencyKey,
  })));
  expect(await screen.findByText("Created · kanban:product:t_real_task")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Create Kanban task" })).toBeNull();
});
