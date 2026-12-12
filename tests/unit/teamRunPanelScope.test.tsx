import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { AgentStoreSeed } from "@/features/agents/state/store";
import { TeamRunPanel } from "@/features/office/components/TeamRunPanel";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import type { GatewayHelloOk } from "@/lib/gateway/protocol/GatewayBrowserClient";

const methods = ["team.runs.start", "team.runs.list", "team.runs.get", "team.runs.wait", "team.runs.cancel"];
const exampleRun = (runId: string, goal: string) => ({
  runId, goal, status: "running" as const, createdAt: 1_800_000_000_000, members: [],
});
const agents = [
  { agentId: "first", name: "First" },
  { agentId: "second", name: "Second" },
] as AgentStoreSeed[];

afterEach(cleanup);

function fixture() {
  const hello: GatewayHelloOk = {
    protocol: 3, type: "hello-ok", adapterType: "hermes", teamRunConnectionScope: "fixture-1",
    features: { methods: [...methods] },
  };
  const initial = exampleRun("old", "Old connection result");
  let runs = [initial];
  const call = vi.fn(async (method: string, params: { runId?: string }) => {
    if (method === "team.runs.start") throw new Error("Confirmation lost");
    if (method === "team.runs.list") return { runs };
    if (method === "team.runs.get") return { run: runs.find(({ runId }) => runId === params.runId) };
    throw new Error(`Unexpected fixture method ${method}`);
  });
  let currentHello = hello;
  const client = { getLastHello: () => currentHello, call } as Pick<GatewayClient, "call" | "getLastHello">;
  return {
    client, call, initial,
    setRuns: (next: typeof runs) => { runs = next; },
    replaceAdapter: () => { currentHello = { ...hello, teamRunConnectionScope: "fixture-2" }; },
  };
}

it("clears an uncertain submission and old results when the adapter at the same URL is replaced", async () => {
  const { client, call, replaceAdapter, setRuns } = fixture();
  const { rerender } = render(<TeamRunPanel client={client} status="connected" agents={agents} />);
  await screen.findByText("Old connection result", { exact: true });

  fireEvent.change(screen.getByLabelText("Shared goal"), { target: { value: "Original gateway goal" } });
  const first = within(screen.getByRole("group", { name: "Assignment 1" }));
  const second = within(screen.getByRole("group", { name: "Assignment 2" }));
  fireEvent.change(first.getByLabelText("Agent"), { target: { value: "first" } });
  fireEvent.change(second.getByLabelText("Agent"), { target: { value: "second" } });
  fireEvent.change(first.getByLabelText("Task"), { target: { value: "First task" } });
  fireEvent.change(second.getByLabelText("Task"), { target: { value: "Second task" } });
  fireEvent.click(screen.getByRole("button", { name: "Start team run" }));
  expect(await screen.findByRole("button", { name: "Retry submission" })).toBeVisible();
  rerender(<TeamRunPanel client={client} status="disconnected" agents={agents} />);

  setRuns([exampleRun("current", "New connection result")]);
  replaceAdapter();
  rerender(<TeamRunPanel client={client} status="connected" agents={agents} />);

  await screen.findByText("New connection result", { exact: true });
  expect(screen.queryByText("Old connection result", { exact: true })).toBeNull();
  expect(screen.getByLabelText("Shared goal")).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Retry submission" })).toBeNull();
  expect(call.mock.calls.filter(([method]) => method === "team.runs.start")).toHaveLength(1);
});

it("keeps the recent-list selection and result aligned when an old run leaves the list", async () => {
  vi.useFakeTimers();
  try {
    const { client, initial, setRuns } = fixture();
    const newer = exampleRun("newer", "New result");
    setRuns([newer, initial]);
    render(<TeamRunPanel client={client} status="connected" agents={agents} />);
    await act(async () => {});
    const select = screen.getByRole("combobox", { name: "Select a team run" });
    await act(async () => fireEvent.change(select, { target: { value: initial.runId } }));
    expect(screen.getByText(initial.goal, { exact: true })).toBeVisible();
    setRuns([newer]);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(select).toHaveValue(newer.runId);
    expect(screen.getByText(newer.goal, { exact: true })).toBeVisible();
    expect(screen.queryByText(initial.goal, { exact: true })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
