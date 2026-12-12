import { expect, test, type Page } from "@playwright/test";
import type { HrAction, HrSnapshot } from "@/features/office/hr/hrTypes";
import { stubStudioRoute } from "./helpers/studioRoute";

const MODEL = "local/fixture:latest";
const REQUEST_ID = "fixture-staffing";
const STAFFING = { role: "Proofreader", department: "Editorial", project: "Handbook", task: "Check the synthetic handbook.",
  skills: [], temporary: false, cost: 1, dueAt: null };

type ActionFrame = HrAction & { connectionScope: string; revision: number; idempotencyKey: string };

async function installGatewayFixture(page: Page, supportsHr: boolean, withLead = false) {
  await page.addInitScript(() => localStorage.setItem("hermes-office-render-mode-v1", "2d"));
  await stubStudioRoute(page, {
    version: 1, gateway: { url: "http://127.0.0.1:9119", token: "", adapterType: "hermes" }, avatars: {}, focused: {},
  });
  await page.route("**/api/office/preferences", (route) => route.fulfill({ json: {
    preferences: { revision: 1, furnitureRevision: 1, furniture: [], onboardingCompleted: true },
  } }));

  const calls: string[] = [];
  const actions: ActionFrame[] = [];
  const agents = [{ id: "hermes", identity: { name: "Hermes" } }];
  if (supportsHr) agents.push({ id: "hr-manager", identity: { name: "HR Manager" } });
  if (withLead) agents.push({ id: "editor", identity: { name: "Editor" } });
  const methods = ["agents.list", "sessions.list", "tasks.list"];
  if (supportsHr) methods.push("hr.status", "hr.action");
  let snapshot: HrSnapshot = {
    ...(withLead ? { departmentStaffing: true } : {}),
    revision: 4, models: [MODEL], skills: ["quality-check"], reports: [], audit: [], requests: [],
    policy: { autoHire: false, autoCoach: false, protectedIds: ["hermes", "hr-manager"], idleDays: [7, 14, 30, 60, 90],
      departments: [{ department: STAFFING.department, budget: 4, maxStaff: 2 }], projects: [{ project: STAFFING.project, budget: 4 }] },
    employees: agents.map(({ id, identity }) => ({ agentId: id, name: identity.name, role: "", department: "", project: "",
      model: MODEL, status: "active", skills: [], temporary: false, protected: true, busy: false, cost: 0,
      joinedAt: 1, lastActiveAt: null, completed: 0, failed: 0, review: "", recommendations: [],
      probationUntil: null, expiresAt: null, canRollback: false })),
  };

  await page.routeWebSocket("**/api/gateway/ws", (socket) => {
    socket.onMessage((data) => {
      const { id, method, params } = JSON.parse(String(data)) as { id: string; method: string; params: ActionFrame };
      calls.push(method);
      const reply = (payload: unknown) => socket.send(JSON.stringify({ type: "res", id, ok: true, payload }));
      const reject = (message: string) => socket.send(JSON.stringify({ type: "res", id, ok: false, error: { code: "INVALID", message } }));
      switch (method) {
        case "connect": return reply({ type: "hello-ok", protocol: 3, adapterType: "hermes", features: { methods },
          ...(supportsHr ? { hrConnectionScope: "fixture-office" } : {}) });
        case "agents.list": return reply({ defaultId: "hermes", mainKey: "main", agents });
        case "sessions.list": return reply({ sessions: [] });
        case "tasks.list": return reply({ board: "default", tasks: [] });
        case "hr.status": return supportsHr ? reply(snapshot) : reject("HR unavailable in this fixture.");
        case "hr.action": {
          actions.push(params);
          if (!supportsHr || params.revision !== snapshot.revision || !params.idempotencyKey) return reject("Invalid HR mutation.");
          if (params.type === "policy" && withLead) {
            snapshot = { ...snapshot, policy: params.policy, revision: snapshot.revision + 1 };
          } else if (params.type === "request") {
            snapshot = { ...snapshot, revision: snapshot.revision + 1, requests: [{
              role: params.role, department: params.department, project: params.project, task: params.task,
              cost: params.cost, temporary: params.temporary, skills: params.skills, dueAt: params.dueAt ?? null,
              id: REQUEST_ID, reason: "Requires operator approval.", status: "pending", agentId: null, model: "",
            }] };
          } else if (params.type === "approve" && params.requestId === REQUEST_ID && snapshot.requests[0]?.status === "pending") {
            snapshot = { ...snapshot, revision: snapshot.revision + 1,
              requests: snapshot.requests.map((request) => ({ ...request, status: "running", reason: "", model: MODEL })) };
          } else return reject("Unexpected HR mutation.");
          return reply(snapshot);
        }
        default: return reply({});
      }
    });
    socket.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "hr-fixture" } }));
  });
  return { calls, actions };
}

async function openHeadquarters(page: Page, calls: string[]) {
  await page.goto("/office");
  await expect.poll(() => calls.includes("agents.list"), { timeout: 25_000 }).toBe(true);
  await page.getByRole("button", { name: "Open headquarters sidebar" }).click();
  return page.getByRole("tablist", { name: "Headquarters panels" });
}

test("confirms a staffing request and its approval through Headquarters", async ({ page }) => {
  test.setTimeout(60_000);
  const { calls, actions } = await installGatewayFixture(page, true);
  const tabs = await openHeadquarters(page, calls);
  const hrTab = tabs.getByRole("tab", { name: "HR Office", exact: true });
  await hrTab.click();
  await expect(hrTab).toHaveAttribute("aria-selected", "true");
  const panel = page.getByRole("tabpanel", { name: "HR Office", exact: true });
  await expect(panel.getByRole("heading", { name: "Human Resources" })).toBeVisible();
  await panel.getByRole("button", { name: "Staffing", exact: true }).click();
  const form = panel.getByTestId("hr-request-form");
  await form.getByLabel("Role", { exact: true }).fill(STAFFING.role);
  await form.getByLabel("Department", { exact: true }).fill(STAFFING.department);
  await form.getByLabel("Project", { exact: true }).fill(STAFFING.project);
  await form.getByLabel("Task", { exact: true }).fill(STAFFING.task);
  await form.getByRole("button", { name: "Request staff", exact: true }).click();

  const confirmation = page.getByTestId("hr-action-confirmation");
  await expect(confirmation).toContainText("Confirm staffing request");
  expect(actions).toEqual([]);
  await confirmation.getByRole("button", { name: "Confirm request", exact: true }).click();
  const request = panel.getByTestId(`hr-request-${REQUEST_ID}`);
  await expect(request.getByText("Awaiting approval", { exact: true })).toBeVisible();
  await expect(request.getByText(STAFFING.task, { exact: true })).toBeVisible();
  expect(actions).toEqual([{ ...STAFFING, type: "request", connectionScope: "fixture-office", revision: 4, idempotencyKey: expect.any(String) }]);

  await request.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(confirmation).toContainText("Approve staffing");
  expect(actions).toHaveLength(1);
  await confirmation.getByRole("button", { name: "Confirm approval", exact: true }).click();
  await expect(request.getByText("In progress", { exact: true })).toBeVisible();
  expect(actions[1]).toEqual({ type: "approve", requestId: REQUEST_ID, connectionScope: "fixture-office", revision: 5, idempotencyKey: expect.any(String) });
  expect(actions[1].idempotencyKey).not.toBe(actions[0].idempotencyKey);
  expect(calls).not.toContain("chat.send");
});

test("omits HR from Headquarters when the gateway lacks HR capabilities", async ({ page }) => {
  test.setTimeout(60_000);
  const { calls, actions } = await installGatewayFixture(page, false);
  const tabs = await openHeadquarters(page, calls);
  await expect(tabs.getByRole("tab", { name: "Inbox" })).toHaveAttribute("aria-selected", "true");
  await expect(tabs.getByRole("tab", { name: "HR Office", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("hr-panel")).toHaveCount(0);
  expect(actions).toEqual([]);
  expect(calls.filter((method) => method.startsWith("hr.") || method === "chat.send")).toEqual([]);
});

test.describe("Dutch HR", () => {
  test.use({ locale: "nl-BE" });

  test("translates staffing controls and preserves the submitted task and protocol", async ({ page }) => {
    test.setTimeout(60_000);
    const { calls, actions } = await installGatewayFixture(page, true);
    await page.goto("/office");
    await expect.poll(() => calls.includes("agents.list"), { timeout: 25_000 }).toBe(true);
    await page.getByRole("button", { name: "Zijbalk van het hoofdkantoor openen" }).click();
    await page.getByRole("tab", { name: "HR-afdeling", exact: true }).click();
    const panel = page.getByRole("tabpanel", { name: "HR-afdeling", exact: true });
    await expect(panel.getByRole("heading", { name: "Personeelszaken" })).toBeVisible();
    await panel.getByRole("button", { name: "Personeelsbezetting", exact: true }).click();
    const form = panel.getByTestId("hr-request-form");
    await form.getByLabel("Rol", { exact: true }).fill(STAFFING.role);
    await form.getByLabel("Afdeling", { exact: true }).fill(STAFFING.department);
    await form.getByLabel("Project", { exact: true }).fill(STAFFING.project);
    // Deliberately use a word that is itself a UI translation key.
    await form.getByLabel("Taak", { exact: true }).fill("Language");
    await form.getByRole("button", { name: "Personeel aanvragen", exact: true }).click();
    const confirmation = page.getByTestId("hr-action-confirmation");
    await expect(confirmation).toBeVisible();
    expect(actions).toEqual([]);
    await confirmation.getByRole("button", { name: "Aanvraag bevestigen", exact: true }).click();
    const request = panel.getByTestId(`hr-request-${REQUEST_ID}`);
    await expect(request.getByText("Wacht op goedkeuring", { exact: true })).toBeVisible();
    await expect(request.getByText("Language", { exact: true })).toBeVisible();
    expect(actions).toEqual([{ ...STAFFING, task: "Language", type: "request",
      connectionScope: "fixture-office", revision: 4, idempotencyKey: expect.any(String) }]);
  });
});

test("an operator authorizes a staffing lead and can open their chat without sending a message", async ({ page }) => {
  const { calls, actions } = await installGatewayFixture(page, true, true);
  const tabs = await openHeadquarters(page, calls);
  await tabs.getByRole("tab", { name: "HR Office" }).click();
  const panel = page.getByRole("tabpanel", { name: "HR Office" });
  await panel.getByRole("button", { name: "Policy", exact: true }).click();
  const policy = panel.getByTestId("hr-policy-form");
  await policy.getByLabel("Authorized staffing lead").selectOption("editor");
  await policy.getByLabel("Department onboarding guidance").fill("Read the style guide.");
  await policy.getByRole("button", { name: "Review policy changes" }).click();
  expect(actions).toEqual([]);
  await page.getByTestId("hr-action-confirmation").getByRole("button", { name: "Save HR policy" }).click();
  await expect(panel.getByText("HR policy saved.")).toBeVisible();
  expect(actions).toMatchObject([{ type: "policy", policy: { departments: [
    { department: STAFFING.department, leadAgentId: "editor", onboardingGuidance: "Read the style guide." },
  ] } }]);
  await panel.getByRole("button", { name: "Staffing", exact: true }).click();
  await panel.getByRole("button", { name: "Chat with Editor" }).click();
  await expect(page.getByTestId("office-chat-viewport")).toContainText("Editor");
  expect(calls).not.toContain("chat.send");
});
