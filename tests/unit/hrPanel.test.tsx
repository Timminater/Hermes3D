import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HrPanel } from "@/features/office/hr/HrPanel";
import type { HrSnapshot } from "@/features/office/hr/hrTypes";
import { useHr } from "@/features/office/hr/useHr";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";
import { GatewayResponseError } from "@/lib/gateway/errors";
import type { GatewayHelloOk } from "@/lib/gateway/protocol/GatewayBrowserClient";

afterEach(cleanup);

const initial: HrSnapshot = {
  revision: 1,
  models: ["model"], skills: ["quality-check"], employees: [], requests: [], reports: [], audit: [],
  policy: { autoHire: true, autoCoach: false, protectedIds: [], departments: [{ department: "Quality", maxStaff: 2, budget: 5 }],
    projects: [{ project: "Release", budget: 1 }], idleDays: [7, 14, 30, 60, 90] },
};

const activeUrl = "ws://test.example";

function setup(overrides: Partial<GatewayHelloOk> = {}) {
  let connectedUrl: string | null = activeUrl;
  let hello: GatewayHelloOk = { type: "hello-ok", protocol: 3, adapterType: "hermes", hrConnectionScope: "first", features: { methods: ["hr.status", "hr.action"] }, ...overrides };
  let snapshot = initial;
  let actionError: unknown = null;
  let handler: Parameters<GatewayClient["onEvent"]>[0] | undefined;
  const call = vi.fn(async (method: string, _params: unknown): Promise<unknown> => {
    if (method === "hr.action" && actionError) throw actionError;
    return snapshot;
  });
  const client = {
    call: call as <T>(method: string, params: unknown) => Promise<T>,
    getLastHello: () => hello,
    getConnectedGatewayUrl: () => connectedUrl,
    onEvent: (subscribe: Parameters<GatewayClient["onEvent"]>[0]) => {
      handler = subscribe;
      return () => { handler = undefined; };
    },
  };
  function Office({ url = activeUrl, visible = true, status = "connected", onOpenLeadChat }: {
    url?: string; visible?: boolean; status?: GatewayStatus; onOpenLeadChat?: (agentId: string) => void;
  }) {
    const hr = useHr({ client, status, gatewayUrl: url });
    return visible ? <HrPanel hr={hr} onOpenLeadChat={onOpenLeadChat} /> : null;
  }
  return {
    Office, call,
    setSnapshot(next: HrSnapshot) { snapshot = next; },
    notifyChanged() { handler?.({ type: "event", event: "hr.changed" }); },
    failAction(error: unknown) { actionError = error; },
    reconnect(url: string, backendScope = "second") {
      connectedUrl = url;
      hello = { ...hello, hrConnectionScope: backendScope };
    },
  };
}

async function openRequest() {
  fireEvent.click(await screen.findByRole("button", { name: "Staffing" }));
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "QA specialist" } });
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "Quality" } });
  fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Release" } });
  fireEvent.change(screen.getByLabelText("Task"), { target: { value: "Check the release candidate" } });
  fireEvent.change(screen.getByLabelText("Staffing credits"), { target: { value: "2" } });
  fireEvent.click(within(screen.getByTestId("hr-request-form")).getByRole("button", { name: "Request staff" }));
  return screen.getByRole("dialog", { name: "Confirm staffing request" });
}

it("uses both budgets, asks before submitting work, and shows funding rejection", async () => {
  const { Office, call, failAction } = setup();
  failAction(new GatewayResponseError({ code: "INVALID_REQUEST", message: "Insufficient project budget." }));
  render(<Office />);
  const confirmation = await openRequest();
  expect(screen.getByText(/Current limits may block a new hire/)).toBeInTheDocument();
  expect(call.mock.calls.filter(([method]) => method === "hr.action")).toHaveLength(0);
  expect(confirmation).toHaveTextContent("QA specialist in Quality for Release");
  expect(confirmation).toHaveTextContent("A new hire will wait for approval");
  fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm request" }));
  expect(await within(confirmation).findByRole("alert")).toHaveTextContent("Insufficient project budget");
  expect(call).toHaveBeenCalledWith("hr.action", expect.objectContaining({ type: "request", department: "Quality", project: "Release", cost: 2,
    revision: 1, connectionScope: "first", idempotencyKey: expect.any(String) }));
});

it("retains the exact uncertain submission after the HR panel closes and retries with the same identity", async () => {
  const { Office, call, failAction, setSnapshot } = setup();
  failAction(new Error("request interrupted"));
  const { rerender } = render(<Office />);
  const confirmation = await openRequest();
  fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm request" }));
  expect(await within(confirmation).findByRole("alert")).toHaveTextContent("did not confirm");
  rerender(<Office visible={false} />);
  setSnapshot({ ...initial, revision: 2 });
  failAction(null);
  rerender(<Office />);
  fireEvent.click(await screen.findByRole("button", { name: "Retry same action" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry same action" })).toBeNull());
  const actions = call.mock.calls.filter(([method]) => method === "hr.action");
  expect(actions).toHaveLength(2);
  expect(actions[0]).toEqual(actions[1]);
});

it("drops dialogs and drafts when switching away from the socket's URL and on a new hello", async () => {
  const { Office, call, reconnect } = setup();
  const { rerender } = render(<Office />);
  await openRequest();
  rerender(<Office url="ws://second.example" />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(/Connect to an authenticated standalone adapter/)).toBeInTheDocument();
  reconnect("ws://second.example");
  rerender(<Office url="ws://second.example" />);
  fireEvent.click(await screen.findByRole("button", { name: "Staffing" }));
  expect(screen.getByLabelText("Task")).toHaveValue("");
  expect(call.mock.calls.some(([method]) => method === "hr.action")).toBe(false);
});

it("keeps the original idempotency key through a reconnect to the same adapter", async () => {
  const { Office, call, failAction, reconnect, setSnapshot } = setup();
  failAction(new Error("request interrupted"));
  const { rerender } = render(<Office />);
  const confirmation = await openRequest();
  fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm request" }));
  expect(await within(confirmation).findByRole("alert")).toHaveTextContent("did not confirm");
  rerender(<Office status="disconnected" />);
  expect(screen.queryByText(/gateway has yet to confirm/)).toBeNull();
  setSnapshot({ ...initial, revision: 3 });
  failAction(null);
  reconnect(activeUrl, "first");
  rerender(<Office />);
  expect(await screen.findByText(/gateway has yet to confirm the staffing request for QA specialist in Quality/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry same action" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry same action" })).toBeNull());
  const actions = call.mock.calls.filter(([method]) => method === "hr.action");
  expect(actions).toHaveLength(2);
  expect(actions[0]).toEqual(actions[1]);
});

it("invalidates an open spending confirmation after an advertised HR change", async () => {
  const { Office, call, setSnapshot, notifyChanged } = setup();
  render(<Office />);
  const confirmation = await openRequest();
  setSnapshot({ ...initial, revision: 2 });
  notifyChanged();
  expect(await within(confirmation).findByRole("alert")).toHaveTextContent("HR records changed");
  expect(within(confirmation).getByRole("button", { name: "Confirm request" })).toBeDisabled();
  expect(call.mock.calls.some(([method]) => method === "hr.action")).toBe(false);
});

it("shows a dispatched result and cancels planned work through the decision confirmation", async () => {
  const { Office, call, setSnapshot } = setup();
  const planned = { id: "planned", role: "Editor", department: "Quality", project: "Release", task: "Edit tomorrow.",
    skills: [], temporary: false, cost: 1, dueAt: Date.now() + 86_400_000, agentId: null, model: "", reason: "",
    status: "planned" as const };
  setSnapshot({ ...initial, requests: [planned, { ...planned, id: "finished", status: "completed", dueAt: null,
    response: "Checked three release notes." }] });
  render(<Office />);
  fireEvent.click(await screen.findByRole("button", { name: "Staffing" }));
  const finished = screen.getByTestId("hr-request-finished");
  fireEvent.click(finished.querySelector("summary")!);
  expect(within(finished).getByText("Checked three release notes.")).toBeVisible();
  const waiting = screen.getByTestId("hr-request-planned");
  fireEvent.click(waiting.querySelector("summary")!);
  fireEvent.click(within(waiting).getByRole("button", { name: "Cancel planned work" }));
  const confirmation = screen.getByRole("dialog", { name: "Cancel planned work" });
  expect(call.mock.calls.some(([method]) => method === "hr.action")).toBe(false);
  fireEvent.click(within(confirmation).getByRole("button", { name: "Confirm cancellation" }));
  await waitFor(() => expect(call).toHaveBeenCalledWith("hr.action", expect.objectContaining({ type: "reject", requestId: "planned" })));
});

it("configures a lead and opens the actual profile chat from the Dutch staffing workspace", async () => {
  const previousLanguage = document.documentElement.lang;
  document.documentElement.lang = "nl";
  try {
    const { Office, call, setSnapshot, notifyChanged } = setup();
    const openChat = vi.fn();
    const lead = {
      agentId: "quality-lead", name: "Rosa", role: "Lead", department: "Quality", project: "", model: "model",
      status: "active" as const, skills: [], temporary: false, protected: false, busy: false, cost: 0, joinedAt: 1,
      lastActiveAt: null, completed: 0, failed: 0, review: "", recommendations: [], probationUntil: null, expiresAt: null, canRollback: false,
    };
    const available = { ...initial, departmentStaffing: true, employees: [lead] };
    setSnapshot(available);
    render(<Office onOpenLeadChat={openChat} />);
    fireEvent.click(await screen.findByRole("button", { name: "Beleid" }));
    fireEvent.change(screen.getByLabelText("Afdelingshoofd met aanvraagrecht"), { target: { value: lead.agentId } });
    const onboardingGuidance = "Gebruik de releasechecklist.";
    fireEvent.change(screen.getByLabelText("Inwerkinstructies voor de afdeling"), { target: { value: onboardingGuidance } });
    fireEvent.click(screen.getByRole("button", { name: "Beleidswijzigingen controleren" }));
    const confirmation = screen.getByRole("dialog", { name: "HR-beleid bevestigen" });
    expect(call.mock.calls.some(([method]) => method === "hr.action")).toBe(false);
    const department = { ...initial.policy.departments[0], leadAgentId: lead.agentId, onboardingGuidance };
    fireEvent.click(within(confirmation).getByRole("button", { name: "HR-beleid opslaan" }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("hr.action", expect.objectContaining({
      type: "policy", policy: expect.objectContaining({ departments: [department] }),
    })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    setSnapshot({ ...available, revision: 2, policy: { ...initial.policy, departments: [department] }, requests: [{
      id: "lead-request", role: "Editor", department: "Quality", project: "Release", task: "Edit the release notes.",
      skills: [], temporary: false, cost: 1, dueAt: null, agentId: null, model: "", status: "pending",
      reason: "Department lead request awaiting operator approval.", requestedByLeadId: lead.agentId,
    }] });
    notifyChanged();
    fireEvent.click(screen.getByRole("button", { name: "Personeelsbezetting" }));
    fireEvent.click(await screen.findByRole("button", { name: "Chatten met Rosa" }));
    expect(openChat).toHaveBeenCalledWith(lead.agentId);
    const request = within(screen.getByTestId("hr-request-lead-request"));
    expect(request.getByText("Aanvragend afdelingshoofd")).toBeVisible();
    expect(request.getByText("Rosa")).toBeVisible();
    expect(request.getByText("De aanvraag van het afdelingshoofd wacht op goedkeuring van een operator.")).toBeVisible();
  } finally {
    document.documentElement.lang = previousLanguage;
  }
});

it("omits coaching and lifecycle actions for the HR Manager even when its protection flag is missing", async () => {
  const { Office, setSnapshot } = setup();
  setSnapshot({ ...initial, employees: [{
    agentId: "hr-manager", name: "HR Manager", role: "HR Manager", department: "Human Resources", project: "", model: "model",
    status: "active", skills: [], temporary: false, protected: false, busy: false, cost: 0, joinedAt: 1,
    lastActiveAt: null, completed: 0, failed: 0, review: "", recommendations: [], probationUntil: null, expiresAt: null, canRollback: false,
  }] });
  render(<Office />);
  fireEvent.click(await screen.findByRole("button", { name: "Employees" }));
  expect(screen.getByText("Protected employees stay active. Their staffing assignments and lifecycle are locked.")).toBeInTheDocument();
  expect(screen.queryByTestId("hr-coaching-form")).toBeNull();
  expect(screen.queryByRole("button", { name: "Move to standby" })).toBeNull();
});

it("does not contact HR without both advertised methods on the standalone protocol", () => {
  const { Office, call } = setup({ features: { methods: ["hr.status"] } });
  render(<Office />);
  expect(call).not.toHaveBeenCalled();
});
