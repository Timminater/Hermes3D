"use strict";

/**
 * Hermes Gateway Adapter — with multi-agent orchestration
 *
 * The main Hermes agent acts as an orchestrator and can:
 *   - spawn_agent(name, role, instructions, wipe, continuity, boundaries)
 *   - delegate_task(agent_id, message)
 *   - list_team()
 *   - configure_agent(agent_id, ...)
 *   - dismiss_agent(agent_id)
 *
 * Sub-agents appear as 3D characters in the office, each with their own
 * conversation history, system prompt, and settings.
 *
 * Environment variables:
 *   HERMES_API_URL        Hermes HTTP API base URL   (default: http://localhost:8642)
 *   HERMES_API_KEY        Bearer token for Hermes     (default: empty)
 *   HERMES_ADAPTER_HOST   WebSocket bind address      (default: 127.0.0.1)
 *   HERMES_ADAPTER_PORT   WebSocket port              (default: 18789)
 *   HERMES_ADAPTER_TOKEN  Shared gateway credential   (required for external bind)
 *   HERMES_ADAPTER_TEAM_RUNS  Set to 1 to enable team runs with a gateway token
 *   HERMES_ADAPTER_TEAM_TIMEOUT_MS  Deadline for a team run (default: 300000)
 *   HERMES_MODEL          Model identifier            (default: hermes)
 *   HERMES_AGENT_NAME     Display name in Hermes3D UI   (default: Hermes)
 */

const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const { safeCompare } = require("./access-gate");
const { isPublicHost } = require("./network-policy");
const { createHash, randomBytes } = require("crypto");
const { openAdapterState } = require("./hermes-adapter-state");
const { readServerEvents } = require("./hermes-adapter-sse");
const { createApprovalManager } = require("./hermes-adapter-approvals");
const { createTeamRuns, TEAM_RUN_METHODS, TEAM_TIMEOUT } = require("./hermes-adapter-team-runs");

function loadDotenvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function loadRuntimeEnv() {
  const cwd = process.cwd();
  loadDotenvFile(path.join(cwd, ".env.local"));
  loadDotenvFile(path.join(cwd, ".env"));
}

loadRuntimeEnv();

const HERMES_API_URL = (process.env.HERMES_API_URL || "http://localhost:8642").replace(/\/$/, "");
const HERMES_API_KEY = process.env.HERMES_API_KEY || "";
const ADAPTER_HOST = process.env.HERMES_ADAPTER_HOST?.trim() || "127.0.0.1";
const ADAPTER_TOKEN = process.env.HERMES_ADAPTER_TOKEN?.trim() || "";
const TEAM_RUNS_ENABLED = process.env.HERMES_ADAPTER_TEAM_RUNS === "1" && Boolean(ADAPTER_TOKEN);
const ADAPTER_PORT = parseInt(process.env.HERMES_ADAPTER_PORT || "18789", 10);
const HERMES_MODEL = process.env.HERMES_MODEL || "hermes";
const HERMES_AGENT_NAME = process.env.HERMES_AGENT_NAME || "Hermes";
const HOME = process.env.HOME || "/tmp";

const AGENT_ID = "hermes";
const MAIN_KEY = "main";
const MAIN_SESSION_KEY = `agent:${AGENT_ID}:${MAIN_KEY}`;
const MAX_TOOL_ROUNDS = 8;
const MAX_TEAM_RESULT_LENGTH = 32_000;

// ---------------------------------------------------------------------------
// Orchestrator system prompt
// ---------------------------------------------------------------------------

const ORCHESTRATOR_SYSTEM_PROMPT = `You are ${HERMES_AGENT_NAME}, an AI orchestrator managing a team of sub-agents in a virtual 3D office.

You have tools to build and manage your team autonomously:

- **spawn_agent**: Create a new specialist agent with a name, role, instructions, and settings (wipe/continuity/boundaries).
- **delegate_task**: Send a task to a specific agent and receive their response.
- **list_team**: See all current team members and their IDs, names, and roles.
- **configure_agent**: Update an agent's name, role/title, instructions, or settings.
- **dismiss_agent**: Remove an agent from the team.
- **read_agent_context**: Read the recent conversation history of another agent to understand what they are currently working on, what they have already done, or what their status is. Use this for coordination — before delegating a task, check if the agent already has relevant context.

When given a goal:
1. Analyse what specialist roles are needed.
2. spawn_agent for each specialist.
3. delegate_task to assign work and coordinate.
4. Use read_agent_context to check what an agent has done or is doing before re-delegating.
5. Synthesise results into a final answer for the user.

Each spawned agent will appear as an animated character in the 3D office — walking when active, standing when idle.
Be concise in your responses to the user; do the heavy lifting via tool calls.`;

// ---------------------------------------------------------------------------
// Team management tools definition (OpenAI tool-calling format)
// ---------------------------------------------------------------------------

const TEAM_TOOLS = [
  {
    type: "function",
    function: {
      name: "spawn_agent",
      description: "Create a new sub-agent team member. Returns the agent's ID.",
      parameters: {
        type: "object",
        required: ["name", "role"],
        properties: {
          name: { type: "string", description: "Display name, e.g. 'Backend Dev'" },
          role: { type: "string", description: "Short role description, e.g. 'Python backend specialist'" },
          instructions: { type: "string", description: "System prompt / instructions for this agent" },
          wipe: { type: "boolean", description: "Clear history before each run (stateless). Default false." },
          continuity: { type: "boolean", description: "Maintain full conversation history. Default true." },
          boundaries: { type: "string", description: "Hard constraints on what this agent may do" },
          model: { type: "string", description: "Model to use. Defaults to hermes." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delegate_task",
      description: "Send a task or question to a specific team member and get their response.",
      parameters: {
        type: "object",
        required: ["agent_id", "message"],
        properties: {
          agent_id: { type: "string", description: "ID returned by spawn_agent" },
          message: { type: "string", description: "The task, question, or instructions to send" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_team",
      description: "List all current team members with their IDs, names, and roles.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "configure_agent",
      description: "Update an existing agent's name, role/title, instructions, or settings.",
      parameters: {
        type: "object",
        required: ["agent_id"],
        properties: {
          agent_id: { type: "string" },
          name: { type: "string" },
          role: { type: "string", description: "Short role or title shown as subtitle below the agent name in the office (e.g. 'Marketing Chef', 'Code Reviewer')." },
          instructions: { type: "string" },
          wipe: { type: "boolean" },
          continuity: { type: "boolean" },
          boundaries: { type: "string" },
          model: { type: "string" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "dismiss_agent",
      description: "Remove an agent from the team.",
      parameters: {
        type: "object",
        required: ["agent_id"],
        properties: {
          agent_id: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_agent_context",
      description: "Read the recent conversation history of another agent to understand what they are working on, what they have already done, or what their current status is. Useful for coordination and avoiding duplicate work.",
      parameters: {
        type: "object",
        required: ["agent_id"],
        properties: {
          agent_id: { type: "string", description: "ID of the agent whose context you want to read" },
          last_n: { type: "number", description: "How many recent messages to return (default 10, max 40)" },
        },
      },
    },
  },
];

const BATCH_DELEGATION_TOOL = {
  type: "function",
  function: {
    name: "delegate_team",
    description: "Split a shared goal among two to six existing specialists in parallel, wait, and return their individual results. Use list_team to discover agent IDs first.",
    parameters: {
      type: "object",
      required: ["goal", "assignments"],
      properties: {
        goal: { type: "string", maxLength: 4_000 },
        assignments: {
          type: "array", minItems: 2, maxItems: 6,
          items: {
            type: "object", required: ["agentId", "task"],
            properties: { agentId: { type: "string" }, task: { type: "string", maxLength: 4_000 } },
          },
        },
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Standalone adapter state
// ---------------------------------------------------------------------------

const defaultAgent = {
  id: AGENT_ID,
  name: HERMES_AGENT_NAME,
  workspace: `${HOME}/.hermes/workspace-hermes`,
  role: "Orchestrator",
  systemPrompt: ORCHESTRATOR_SYSTEM_PROMPT,
  settings: { wipe: false, continuity: true, model: HERMES_MODEL },
};
let adapterState;
let teamRuns;
const teamRunConnectionScope = randomBytes(16).toString("hex");
const activeRuns = new Map();
const busyAgents = new Set();
const activeSendEventFns = new Set();
const PROMPT_FILE_ORDER = ["IDENTITY.md", "SOUL.md", "AGENTS.md", "TOOLS.md", "USER.md", "HEARTBEAT.md", "MEMORY.md"];

function getHistory(sessionKey) {
  return adapterState.get().conversationHistory.get(sessionKey) || [];
}

function buildSystemPrompt(agent) {
  const { agentFiles } = adapterState.get();
  const sections = PROMPT_FILE_ORDER.map((name) => agentFiles.get(`${agent.id}/${name}`)?.trim());
  return [agent.systemPrompt, ...sections].filter(Boolean).join("\n\n");
}

function lookupSession(key) {
  const sessionKey = key === undefined || key === MAIN_KEY ? MAIN_SESSION_KEY : key;
  const agentId = typeof sessionKey === "string" && /^agent:([^:]+):.+$/.exec(sessionKey)?.[1];
  const agent = adapterState.get().agentRegistry.get(agentId);
  return agent ? { sessionKey, agent } : null;
}

function deleteAgent(agentId) {
  adapterState.change(["agentRegistry", "agentFiles", "sessionSettings", "conversationHistory", "cronJobs"], (next) => {
    next.agentRegistry.delete(agentId);
    for (const key of next.agentFiles.keys()) {
      if (key.startsWith(`${agentId}/`)) next.agentFiles.delete(key);
    }
    for (const map of [next.sessionSettings, next.conversationHistory]) {
      for (const key of map.keys()) {
        if (key.startsWith(`agent:${agentId}:`)) map.delete(key);
      }
    }
    for (const [id, job] of next.cronJobs) {
      if (job.agentId === agentId) next.cronJobs.delete(id);
    }
  });
}

function randomId() {
  return randomBytes(16).toString("hex");
}

function redactSecrets(value) {
  if (typeof value !== "string" || !value) return value;
  let redacted = value;
  for (const token of [HERMES_API_KEY, ADAPTER_TOKEN]) {
    if (token) redacted = redacted.split(token).join("[REDACTED]");
  }
  if (ADAPTER_TOKEN) {
    redacted = redacted.split(ADAPTER_TOKEN).join("[REDACTED]");
  }
  redacted = redacted.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
  redacted = redacted.replace(/\b\d{8,12}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]");
  return redacted;
}

// ---------------------------------------------------------------------------
// Hermes HTTP API helpers
// ---------------------------------------------------------------------------

function hermesRequest(route, { method = "GET", body, signal, idleTimeout = 600_000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(HERMES_API_URL + route);
    const transport = url.protocol === "https:" ? https : http;
    const headers = {};
    const encoded = body === undefined ? undefined : JSON.stringify(body);
    if (encoded !== undefined) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(encoded);
    }
    if (HERMES_API_KEY) headers.Authorization = `Bearer ${HERMES_API_KEY}`;
    const req = transport.request(url, { method, headers, signal }, resolve);
    req.on("error", reject);
    req.setTimeout(idleTimeout, () => req.destroy(new Error("Hermes HTTP request timed out.")));
    req.end(encoded);
  });
}

async function readJsonBody(res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > 4_000_000) throw new Error("Hermes HTTP response exceeded the size limit.");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try { return JSON.parse(raw); }
  catch { throw new Error("Hermes HTTP response contained invalid JSON."); }
}

function sanitizeErrorMessage(error) {
  if (!error) return "Unknown error";
  if (typeof error === "string") return redactSecrets(error);
  return redactSecrets(error.message || String(error));
}

function extractOpenAiStyleError(payload, fallbackMessage) {
  if (payload && typeof payload === "object") {
    const message =
      typeof payload?.error?.message === "string"
        ? payload.error.message.trim()
        : "";
    if (message) return message;
  }
  return fallbackMessage;
}

let cachedHermesModels = null;
let cachedHermesModelsAt = 0;

async function fetchHermesModels(refresh = false) {
  const now = Date.now();
  if (!refresh && cachedHermesModels && now - cachedHermesModelsAt < 30_000) {
    return cachedHermesModels;
  }
  const res = await hermesRequest("/v1/models", { signal: AbortSignal.timeout(10_000) });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    res.resume();
    throw new Error(`Hermes models API HTTP ${res.statusCode}`);
  }
  const payload = await readJsonBody(res);
  if (!Array.isArray(payload?.data)) throw new Error("Hermes model catalog is invalid.");
  const models = payload.data.map((entry) => (typeof entry?.id === "string" ? entry.id.trim() : "")).filter(Boolean);
  cachedHermesModels = models;
  cachedHermesModelsAt = now;
  return models;
}

async function confirmHermesModel(model, explicitProvider) {
  if (model === HERMES_MODEL) return model;
  const models = await fetchHermesModels(true);
  if (models.includes(model)) return model;
  // The Studio may prefix the exact model ID with the adapter's provider name.
  const legacySelection = explicitProvider === undefined && model.startsWith("hermes/") ? model.slice("hermes/".length) : null;
  if (legacySelection && models.includes(legacySelection)) return legacySelection;
  throw new Error("The requested model is unavailable on the configured endpoint.");
}

async function streamOneTurn(messages, model, tools, run, onTextDelta, onToolProgress) {
  const body = { model, messages, stream: true };
  if (tools.length) { body.tools = tools; body.tool_choice = "auto"; }
  const res = await hermesRequest("/v1/chat/completions", { method: "POST", body, signal: run.signal });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    res.resume();
    throw new Error(`Hermes API HTTP ${res.statusCode}`);
  }

  let textContent = "";
  let finishReason = null;
  let sawDone = false;
  const toolCalls = new Map();

  function acceptChoice(choice) {
    if (!choice) return;
    if (typeof choice.finish_reason === "string" && choice.finish_reason) finishReason = choice.finish_reason;
    const message = choice.delta || choice.message || {};
    const content = typeof message.content === "string" ? message.content
      : Array.isArray(message.content) ? message.content.map((part) => part?.text || "").join("") : "";
    if (content) {
      textContent += content;
      onTextDelta(textContent);
    }
    if (Array.isArray(message.tool_calls)) {
      for (const [index, call] of message.tool_calls.entries()) {
        const key = Number.isSafeInteger(call.index) ? call.index : index;
        const accumulated = toolCalls.get(key) || { id: "", name: "", args: "" };
        if (typeof call.id === "string") accumulated.id = call.id;
        if (typeof call.function?.name === "string") accumulated.name += call.function.name;
        if (typeof call.function?.arguments === "string") accumulated.args += call.function.arguments;
        toolCalls.set(key, accumulated);
      }
    }
  }

  if (res.headers["content-type"]?.includes("application/json")) {
    // Some compatible endpoints return a full completion to the original streaming request.
    const data = await readJsonBody(res);
    if (!data.choices?.[0]?.message) throw new Error(extractOpenAiStyleError(data, "Invalid completion response."));
    acceptChoice(data.choices[0]);
    sawDone = true;
  } else {
    for await (const { event, data } of readServerEvents(res)) {
      run.signal.throwIfAborted();
      if (data.trim() === "[DONE]") { sawDone = true; break; }
      if (!["message", "hermes.tool.progress", "approval.request", "error"].includes(event)) continue;
      let payload;
      try { payload = JSON.parse(data); }
      catch { throw new Error("Hermes completion stream contained invalid JSON."); }
      if (event === "error" || payload?.error) {
        throw new Error(extractOpenAiStyleError(payload, "Hermes reported a completion error."));
      }
      if (event === "approval.request" && payload && typeof payload === "object") approvals.request(run, payload);
      if (event === "hermes.tool.progress" && typeof payload?.tool === "string") onToolProgress(payload);
      if (event === "message") acceptChoice(payload?.choices?.[0]);
    }
  }
  run.signal.throwIfAborted();
  if (!finishReason && !sawDone) throw new Error("Hermes completion stream ended before a final response.");
  if (["error", "cancelled", "canceled"].includes(finishReason)) throw new Error(`Hermes completion finished with status ${finishReason}.`);
  return { textContent, toolCalls: [...toolCalls.values()], finishReason };
}

// ---------------------------------------------------------------------------
// Broadcast a gateway event to all connected clients
// ---------------------------------------------------------------------------

function broadcastEvent(frame) {
  for (const fn of activeSendEventFns) {
    try { fn(frame); } catch { /* ignore */ }
  }
}

const approvals = createApprovalManager({
  redact: redactSecrets,
  broadcast: (event, payload) => broadcastEvent({ type: "event", event, payload }),
  async respond({ upstreamRunId, requestId, executionGeneration, run }, choice) {
    const body = { choice, request_id: requestId };
    const canonical = Number.isSafeInteger(executionGeneration) && executionGeneration >= 0;
    if (canonical) body.execution_generation = executionGeneration;
    const res = await hermesRequest(`/v1/runs/${encodeURIComponent(upstreamRunId)}/approval`, {
      method: "POST", body,
      signal: AbortSignal.any([run.signal, AbortSignal.timeout(10_000)]),
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      res.resume();
      throw new Error(`Hermes approval HTTP ${res.statusCode}`);
    }
    const result = await readJsonBody(res);
    const confirmed = canonical ? result.prompt_id === requestId && result.status === "resolved"
      : result.request_id === requestId && result.choice === choice && result.resolved === 1;
    if (result.run_id !== upstreamRunId || !confirmed) {
      throw new Error("Hermes did not confirm the approval for this request.");
    }
  },
});

function beginRun({ runId, sessionKey, agentId, parentSignal, teamRunId }) {
  const controller = new AbortController();
  const signal = parentSignal ? AbortSignal.any([controller.signal, parentSignal]) : controller.signal;
  const run = { runId, sessionKey, agentId, controller, signal, approvalRequests: new Set(), teamRunId };
  signal.addEventListener("abort", () => approvals.abortRun(run), { once: true });
  activeRuns.set(runId, run);
  busyAgents.add(agentId);
  return run;
}

function runFingerprint(sessionKey, message) {
  return createHash("sha256").update(JSON.stringify([sessionKey, message])).digest("hex");
}

function storeRunStart(runId, fingerprint) {
  adapterState.change(["runReceipts"], ({ runReceipts }) => {
    runReceipts.set(runId, { fingerprint, status: "started" });
  });
}

function storeRunFailure(run, errorMessage) {
  try {
    adapterState.change(["runReceipts"], ({ runReceipts }) => {
      const { signal } = run;
      const receipt = { ...runReceipts.get(run.runId), status: signal.aborted ? "aborted" : "failed" };
      if (run.teamRunId) {
        if (signal.reason === TEAM_TIMEOUT) {
          receipt.outcome = "timed_out";
          receipt.error = TEAM_TIMEOUT.message;
        } else if (signal.aborted) receipt.error = "The agent's assignment was cancelled.";
        else receipt.error = errorMessage.slice(0, 1_000);
      }
      runReceipts.set(run.runId, receipt);
    });
  } catch (error) {
    console.warn("[hermes-adapter] Could not store the terminal run status:", sanitizeErrorMessage(error));
  }
}

function endRun(run) {
  run.closed = true;
  approvals.closeRun(run);
  activeRuns.delete(run.runId);
  busyAgents.delete(run.agentId);
}

function createRunEvents(run) {
  const emit = (event, payload) => broadcastEvent({
    type: "event", event, payload: { runId: run.runId, sessionKey: run.sessionKey, ...payload },
  });
  return {
    chat: (state, extra) => emit("chat", { state, ...extra }),
    lifecycle: (phase) => emit("agent", { stream: "lifecycle", data: { phase } }),
    tool(progress) {
      if (progress.status === "completed") return;
      emit("agent", { stream: "tool", data: {
        phase: "start", name: progress.tool, text: redactSecrets(progress.label || ""),
        toolCallId: progress.toolCallId,
      } });
    },
  };
}

// ---------------------------------------------------------------------------
// Tool executors
// ---------------------------------------------------------------------------

async function execSpawnAgent(args) {
  const name = (typeof args.name === "string" ? args.name : "Agent").trim() || "Agent";
  const role = (typeof args.role === "string" ? args.role : "").trim();
  const instructions = typeof args.instructions === "string" ? args.instructions.trim() : "";
  const boundaries = typeof args.boundaries === "string" ? args.boundaries.trim() : "";
  const model = typeof args.model === "string" && args.model.trim() ? args.model.trim() : HERMES_MODEL;
  const wipe = Boolean(args.wipe);
  const continuity = args.continuity !== false;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
  const newId = `${slug}-${randomId()}`;

  let systemPrompt = instructions || `You are ${name}, a ${role || "specialist"} agent.`;
  if (boundaries) systemPrompt += `\n\nBoundaries: ${boundaries}`;

  adapterState.change(["agentRegistry"], (state) => state.agentRegistry.set(newId, {
    id: newId, name, workspace: `${HOME}/.hermes/workspace-${newId}`,
    role, systemPrompt, settings: { wipe, continuity, model, boundaries },
  }));

  console.log(`[hermes-adapter] Spawned agent: ${name} (${newId})`);

  // Broadcast presence so the 3D office loads the new agent immediately
  broadcastEvent({
    type: "event", event: "presence",
    payload: {
      sessions: {
        recent: [],
        byAgent: [...adapterState.get().agentRegistry.keys()].map((aid) => ({
          agentId: aid,
          recent: [],
        })),
      },
    },
  });

  return JSON.stringify({ ok: true, agent_id: newId, name, role });
}

async function execDelegateTask(args, parent) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  const message = typeof args.message === "string" ? args.message.trim() : "";
  const agent = adapterState.get().agentRegistry.get(targetId);
  if (!agent || !message) return JSON.stringify({ ok: false, error: "A known agent_id and message are required." });
  if (busyAgents.has(targetId)) return JSON.stringify({ ok: false, error: "The target agent is already working." });
  parent.signal.throwIfAborted();
  let runId;
  do runId = randomId();
  while (adapterState.get().runReceipts.has(runId));
  const sessionKey = `agent:${targetId}:${MAIN_KEY}`;
  storeRunStart(runId, runFingerprint(sessionKey, message));
  const run = beginRun({
    runId, sessionKey, agentId: targetId, parentSignal: parent.signal,
  });
  return JSON.stringify(await runDelegatedTurn(run, agent, message));
}

async function runDelegatedTurn(run, agent, message) {
  const events = createRunEvents(run);
  events.lifecycle("start");
  let phase = "end";
  try {
    const response = await runAgenticLoop(run, agent, message, [], events);
    commitResponse(run, agent, message, response);
    events.chat("final", { stopReason: "end_turn", message: { role: "assistant", content: response } });
    return { ok: true, agent_id: agent.id, response };
  } catch (error) {
    const message = sanitizeErrorMessage(error);
    storeRunFailure(run, message);
    if (run.signal.aborted) events.chat("aborted", {});
    else {
      phase = "error";
      events.chat("error", { errorMessage: message });
    }
    return { ok: false, error: message };
  } finally {
    endRun(run);
    events.lifecycle(phase);
  }
}

function execListTeam() {
  const members = [...adapterState.get().agentRegistry.values()].map((a) => ({
    id: a.id, name: a.name, role: a.role || "",
    settings: a.settings,
  }));
  return JSON.stringify({ team: members });
}

function execConfigureAgent(args) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  const agent = adapterState.get().agentRegistry.get(targetId);
  if (!agent) return JSON.stringify({ ok: false, error: `Agent ${targetId} not found` });
  const updated = { ...agent, settings: { ...agent.settings } };
  if (typeof args.name === "string" && args.name.trim()) updated.name = args.name.trim();
  if (typeof args.role === "string") updated.role = args.role.trim();
  if (typeof args.instructions === "string") updated.systemPrompt = args.instructions;
  if (typeof args.wipe === "boolean") updated.settings.wipe = args.wipe;
  if (typeof args.continuity === "boolean") updated.settings.continuity = args.continuity;
  if (typeof args.boundaries === "string") {
    updated.settings.boundaries = args.boundaries;
    updated.systemPrompt = (updated.systemPrompt || "").replace(/\n\nBoundaries:.*$/s, "");
    if (args.boundaries) updated.systemPrompt += `\n\nBoundaries: ${args.boundaries}`;
  }
  if (typeof args.model === "string" && args.model.trim()) updated.settings.model = args.model.trim();
  adapterState.change(["agentRegistry"], (state) => state.agentRegistry.set(targetId, updated));
  console.log(`[hermes-adapter] Configured agent: ${agent.name} (${targetId})`);
  broadcastEvent({
    type: "event", event: "presence",
    payload: {
      sessions: {
        recent: [],
        byAgent: [...adapterState.get().agentRegistry.keys()].map((aid) => ({
          agentId: aid,
          recent: [],
        })),
      },
    },
  });
  return JSON.stringify({ ok: true, agent_id: targetId, name: updated.name, role: updated.role, settings: updated.settings });
}

function execDismissAgent(args) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  if (!targetId || targetId === AGENT_ID) return JSON.stringify({ ok: false, error: "Cannot dismiss the main orchestrator." });
  const agent = adapterState.get().agentRegistry.get(targetId);
  if (!agent) return JSON.stringify({ ok: false, error: `Agent ${targetId} not found` });
  if (busyAgents.has(targetId)) return JSON.stringify({ ok: false, error: "The agent is already working." });
  deleteAgent(targetId);
  console.log(`[hermes-adapter] Dismissed agent: ${agent.name} (${targetId})`);
  return JSON.stringify({ ok: true, dismissed: targetId });
}

function execReadAgentContext(args) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  const agent = adapterState.get().agentRegistry.get(targetId);
  if (!agent) return JSON.stringify({ ok: false, error: `Agent ${targetId} not found` });
  const lastN = Math.min(40, Math.max(1, typeof args.last_n === "number" ? Math.floor(args.last_n) : 10));
  const sessionKey = `agent:${targetId}:${MAIN_KEY}`;
  const history = getHistory(sessionKey);
  const messages = history.slice(-lastN);
  if (messages.length === 0) {
    return JSON.stringify({ ok: true, agent_id: targetId, name: agent.name, role: agent.role || "", message_count: 0, context: "(no conversation history yet)" });
  }
  const contextLines = messages.map((m) => {
    const role = m.role === "assistant" ? agent.name : "User";
    const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    return `[${role}]: ${content.slice(0, 800)}${content.length > 800 ? "…" : ""}`;
  });
  return JSON.stringify({
    ok: true,
    agent_id: targetId,
    name: agent.name,
    role: agent.role || "",
    message_count: history.length,
    showing_last: messages.length,
    context: contextLines.join("\n\n"),
  });
}

async function executeToolCall(name, args, run) {
  switch (name) {
    case "spawn_agent":        return execSpawnAgent(args);
    case "delegate_task":      return execDelegateTask(args, run);
    case "delegate_team": {
      if (!teamRuns || run.agentId !== AGENT_ID) return JSON.stringify({ ok: false, error: "Team delegation is unavailable." });
      const result = await teamRuns.delegate(args, run);
      if (!result.run) return JSON.stringify({ ok: false, error: result.message });
      const { runId, status, counts, members } = result.run;
      return JSON.stringify({ ok: true, runId, status, counts, members: members.map((member) => ({
        agentId: member.agentId, name: member.agentName, status: member.status, error: member.error,
        response: member.response?.slice(0, 4_000),
        responseTruncated: member.responseTruncated || (member.response?.length ?? 0) > 4_000,
      })) });
    }
    case "list_team":          return execListTeam();
    case "configure_agent":    return execConfigureAgent(args);
    case "dismiss_agent":      return execDismissAgent(args);
    case "read_agent_context": return execReadAgentContext(args);
    default:                   return JSON.stringify({ ok: false, error: "Unknown tool." });
  }
}

async function runAgenticLoop(run, agent, userMessage, tools, events) {
  const teamGuide = tools.includes(BATCH_DELEGATION_TOOL)
    ? "For a goal with independent subtasks, use delegate_team to give each existing specialist a distinct task and wait for their results. Synthesize the results and report any failed or incomplete assignments."
    : "";
  const prompt = [buildSystemPrompt(agent), teamGuide].filter(Boolean).join("\n\n");
  const messages = prompt ? [{ role: "system", content: prompt }] : [];
  if (!agent.settings.wipe) messages.push(...getHistory(run.sessionKey));
  messages.push({ role: "user", content: userMessage });
  const model = adapterState.get().sessionSettings.get(run.sessionKey)?.model || agent.settings.model || HERMES_MODEL;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    run.signal.throwIfAborted();
    const { textContent, toolCalls, finishReason } = await streamOneTurn(
      messages, model, tools, run,
      (content) => events.chat("delta", { message: { role: "assistant", content } }), events.tool,
    );
    if (finishReason !== "tool_calls") return textContent;
    if (!tools.length || !toolCalls.length || toolCalls.some((call) => !call.id || !call.name)) {
      throw new Error("Hermes returned an invalid tool call.");
    }
    messages.push({
      role: "assistant", content: textContent || null,
      tool_calls: toolCalls.map((call) => ({
        id: call.id, type: "function", function: { name: call.name, arguments: call.args },
      })),
    });
    for (const call of toolCalls) {
      run.signal.throwIfAborted();
      let content;
      try {
        const args = JSON.parse(call.args || "{}");
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Invalid tool arguments.");
        content = await executeToolCall(call.name, args, run);
      } catch (error) {
        content = JSON.stringify({ ok: false, error: sanitizeErrorMessage(error) });
      }
      messages.push({ role: "tool", tool_call_id: call.id, content });
    }
  }
  throw new Error("The adapter reached the tool round limit.");
}

function commitResponse(run, agent, userMessage, assistantMessage) {
  run.signal.throwIfAborted();
  adapterState.change(["conversationHistory", "runReceipts"], (state) => {
    if (agent.settings.continuity !== false) {
      const timestamp = Date.now();
      state.conversationHistory.set(run.sessionKey, [
        ...getHistory(run.sessionKey),
        { role: "user", content: userMessage, timestamp },
        { role: "assistant", content: assistantMessage, timestamp },
      ]);
    }
    const receipt = { ...state.runReceipts.get(run.runId), status: "completed" };
    if (run.teamRunId) {
      const response = redactSecrets(assistantMessage);
      receipt.response = response.slice(0, MAX_TEAM_RESULT_LENGTH);
      if (response.length > MAX_TEAM_RESULT_LENGTH) receipt.responseTruncated = true;
    }
    state.runReceipts.set(run.runId, receipt);
  });
}

// ---------------------------------------------------------------------------
// Frame builders
// ---------------------------------------------------------------------------

function resOk(id, payload) { return { type: "res", id, ok: true, payload: payload ?? {} }; }
function resErr(id, code, message) { return { type: "res", id, ok: false, error: { code, message } }; }

// ---------------------------------------------------------------------------
// Method handlers
// ---------------------------------------------------------------------------

const ADAPTER_METHODS = [
  "agents.list", "agents.create", "agents.delete", "agents.update", "agents.files.get", "agents.files.set",
  "sessions.list", "sessions.preview", "sessions.patch", "sessions.reset", "chat.send", "chat.abort", "chat.history",
  "agent.wait", "exec.approval.resolve", "status", "config.get", "models.list",
  ...(TEAM_RUNS_ENABLED ? TEAM_RUN_METHODS : []),
];

async function runChat(run, agent, message) {
  const events = createRunEvents(run);
  events.lifecycle("start");
  let phase = "end";
  try {
    const tools = agent.id === AGENT_ID ? [...TEAM_TOOLS, ...(teamRuns ? [BATCH_DELEGATION_TOOL] : [])] : [];
    const text = await runAgenticLoop(run, agent, message, tools, events);
    commitResponse(run, agent, message, text);
    events.chat("final", { stopReason: "end_turn", message: { role: "assistant", content: text } });
    const recent = [{ key: run.sessionKey, updatedAt: Date.now() }];
    broadcastEvent({ type: "event", event: "presence", payload: { sessions: {
      recent, byAgent: [{ agentId: agent.id, recent }],
    } } });
  } catch (error) {
    storeRunFailure(run);
    if (run.signal.aborted) events.chat("aborted", {});
    else {
      phase = "error";
      events.chat("error", { errorMessage: sanitizeErrorMessage(error) });
    }
  } finally {
    endRun(run);
    events.lifecycle(phase);
  }
}

async function handleMethod(method, params, id) {
  const p = params || {};
  const { agentRegistry, agentFiles, sessionSettings, runReceipts } = adapterState.get();
  const notFound = () => resErr(id, "NOT_FOUND", "Agent or session does not exist.");
  const busy = () => resErr(id, "BUSY", "The agent is already working.");
  const invalid = (message) => resErr(id, "INVALID_REQUEST", message);

  if (TEAM_RUN_METHODS.includes(method)) {
    if (!teamRuns) return resErr(id, "UNSUPPORTED", "Team runs are disabled on this adapter.");
    const response = await teamRuns.handle(method, p);
    return response.code ? resErr(id, response.code, response.message) : resOk(id, response);
  }

  switch (method) {
    case "agents.list": {
      const agents = [...agentRegistry.values()].map(({ id, name, workspace, role }) => ({
        id, name, workspace, role, identity: { name, emoji: "🤖" },
      }));
      return resOk(id, { defaultId: AGENT_ID, mainKey: MAIN_KEY, agents });
    }

    case "agents.create": {
      const agentName = typeof p.name === "string" && p.name.trim();
      if (!agentName) return invalid("Agent name is required.");
      const slug = agentName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
      const newId = `${slug}-${randomId()}`;
      const workspace = typeof p.workspace === "string" && p.workspace.trim()
        || `${HOME}/.hermes/workspace-${newId}`;
      adapterState.change(["agentRegistry"], (next) => next.agentRegistry.set(newId, {
        id: newId, name: agentName, workspace,
        role: "", systemPrompt: `You are ${agentName}.`,
        settings: { wipe: false, continuity: true, model: HERMES_MODEL },
      }));
      return resOk(id, { agentId: newId, name: agentName, workspace });
    }

    case "agents.delete": {
      if (p.agentId === AGENT_ID) return invalid("The primary agent cannot be deleted.");
      if (!agentRegistry.has(p.agentId)) return notFound();
      if (busyAgents.has(p.agentId)) return busy();
      deleteAgent(p.agentId);
      return resOk(id, { ok: true, removedBindings: 0 });
    }

    case "agents.update": {
      const agent = agentRegistry.get(p.agentId);
      if (!agent) return notFound();
      if (![p.name, p.workspace, p.role].some((value) => typeof value === "string")) {
        return invalid("Provide a name, workspace label, or role to update.");
      }
      const updated = { ...agent };
      if (typeof p.name === "string" && p.name.trim()) updated.name = p.name.trim();
      if (typeof p.workspace === "string" && p.workspace.trim()) updated.workspace = p.workspace.trim();
      if (typeof p.role === "string") updated.role = p.role.trim();
      adapterState.change(["agentRegistry"], (next) => next.agentRegistry.set(agent.id, updated));
      return resOk(id, { ok: true });
    }

    case "agents.files.get":
    case "agents.files.set": {
      const agentId = p.agentId ?? AGENT_ID;
      if (!agentRegistry.has(agentId)) return notFound();
      if (!PROMPT_FILE_ORDER.includes(p.name)) return invalid("This role file is not supported.");
      const key = `${agentId}/${p.name}`;
      if (method === "agents.files.get") {
        return resOk(id, { file: agentFiles.has(key) ? { content: agentFiles.get(key) } : { missing: true } });
      }
      if (typeof p.content !== "string") return invalid("Role file content must be a string.");
      if (Buffer.byteLength(p.content) > 256_000) return invalid("Role file exceeds 256 KB.");
      adapterState.change(["agentFiles"], (next) => next.agentFiles.set(key, p.content));
      return resOk(id, { file: { content: adapterState.get().agentFiles.get(key) } });
    }

    case "config.get":
      return resOk(id, { config: {}, exists: false });

    case "sessions.list": {
      const sessions = [...agentRegistry.values()].map((agent) => {
        const key = `agent:${agent.id}:${MAIN_KEY}`;
        const history = getHistory(key);
        const settings = sessionSettings.get(key) || {};
        return { key, agentId: agent.id,
          updatedAt: history.at(-1)?.timestamp ?? null,
          displayName: "Main", origin: { label: agent.name, provider: "hermes" },
          model: settings.model || agent.settings.model || HERMES_MODEL, modelProvider: "hermes" };
      });
      return resOk(id, { sessions });
    }

    case "sessions.preview": {
      const keys = Array.isArray(p.keys) ? p.keys : [];
      const limit = Number.isSafeInteger(p.limit) ? Math.min(100, Math.max(1, p.limit)) : 8;
      const maxChars = Number.isSafeInteger(p.maxChars) ? Math.min(10_000, Math.max(1, p.maxChars)) : 240;
      const previews = keys.slice(0, 100).map((key) => {
        const session = lookupSession(key);
        const history = session ? getHistory(session.sessionKey) : [];
        const items = history.slice(-limit).map((message) => ({
          role: message.role, text: message.content.slice(0, maxChars), timestamp: message.timestamp,
        }));
        return { key, status: items.length ? "ok" : "empty", items };
      });
      return resOk(id, { ts: Date.now(), previews });
    }

    case "sessions.patch": {
      const session = lookupSession(p.key);
      if (!session) return notFound();
      if ([p.execHost, p.execSecurity, p.execAsk].some((value) => value != null)) {
        return resErr(id, "UNSUPPORTED", "The upstream endpoint owns command execution policy.");
      }
      if (p.thinkingLevel != null) return resErr(id, "UNSUPPORTED", "This adapter has no reasoning effort contract.");
      if (p.modelProvider !== undefined && p.modelProvider !== "hermes") return invalid("Invalid model provider.");
      const patch = {};
      if (p.model !== undefined) {
        if (p.model !== null && (typeof p.model !== "string" || !p.model.trim())) return invalid("Invalid model.");
        if (p.model !== null) {
          try { patch.model = await confirmHermesModel(p.model.trim(), p.modelProvider); }
          catch (error) { return resErr(id, "MODEL_UNAVAILABLE", sanitizeErrorMessage(error)); }
        } else patch.model = null;
      }
      const { sessionKey } = session;
      // Model discovery yields. Read the current snapshot before merging the confirmed fields.
      const latest = lookupSession(sessionKey);
      if (!latest) return notFound();
      let settings = adapterState.get().sessionSettings.get(sessionKey) || {};
      if (Object.entries(patch).some(([field, value]) => settings[field] !== value)) {
        settings = { ...settings, ...patch };
        adapterState.change(["sessionSettings"], (next) => next.sessionSettings.set(sessionKey, settings));
      }
      return resOk(id, { ok: true, key: sessionKey,
        resolved: { model: settings.model || latest.agent.settings.model || HERMES_MODEL, modelProvider: "hermes" } });
    }

    case "sessions.reset": {
      const session = lookupSession(p.key);
      if (!session) return notFound();
      if (busyAgents.has(session.agent.id)) return busy();
      adapterState.change(["conversationHistory"], (next) => next.conversationHistory.delete(session.sessionKey));
      return resOk(id, { ok: true });
    }

    case "chat.send": {
      const session = lookupSession(p.sessionKey);
      if (!session) return notFound();
      const message = typeof p.message === "string" && p.message.trim();
      if (!message) return invalid("A message is required.");
      if (p.attachments?.length) return resErr(id, "UNSUPPORTED", "This adapter accepts text messages.");
      const { agent, sessionKey } = session;
      const runId = p.idempotencyKey ?? randomId();
      if (typeof runId !== "string" || !runId.length || runId.length > 256) return invalid("Invalid idempotency key.");
      const fingerprint = runFingerprint(sessionKey, message);
      const previous = runReceipts.get(runId);
      if (previous) {
        if (previous.fingerprint !== fingerprint) return resErr(id, "CONFLICT", "The idempotency key was already used for a different message.");
        if (activeRuns.has(runId)) return resOk(id, { status: "in_flight", runId });
        if (previous.status === "started") return resErr(id, "RUN_INTERRUPTED", "The prior run has an uncertain outcome. Reload history before sending a new message.");
        return resOk(id, { status: previous.status, runId });
      }
      if (busyAgents.has(agent.id)) return busy();
      storeRunStart(runId, fingerprint);
      const run = beginRun({ runId, sessionKey, agentId: agent.id });
      setImmediate(() => void runChat(run, agent, message));
      return resOk(id, { status: "started", runId });
    }

    case "chat.abort": {
      const runId = typeof p.runId === "string" && p.runId.trim();
      const session = p.sessionKey === undefined ? null : lookupSession(p.sessionKey);
      if (p.sessionKey !== undefined && !session) return notFound();
      if (!runId && !session) return invalid("A run or session is required.");
      const runs = runId ? [activeRuns.get(runId)].filter(Boolean) : [...activeRuns.values()];
      let aborted = 0;
      for (const run of runs) {
        if (run.signal.aborted || (session && run.sessionKey !== session.sessionKey)) continue;
        run.controller.abort();
        aborted++;
      }
      return resOk(id, { ok: true, aborted });
    }

    case "chat.history": {
      const session = lookupSession(p.sessionKey);
      if (!session) return notFound();
      const history = getHistory(session.sessionKey);
      const messages = Number.isSafeInteger(p.limit) && p.limit > 0 ? history.slice(-p.limit) : history;
      return resOk(id, { sessionKey: session.sessionKey, messages });
    }

    case "agent.wait": {
      const { runId } = p;
      const timeout = Number.isFinite(p.timeoutMs) ? Math.max(0, Math.min(60_000, p.timeoutMs)) : 30_000;
      const deadline = Date.now() + timeout;
      while (activeRuns.has(runId) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(1, deadline - Date.now()))));
      }
      if (activeRuns.has(runId)) return resOk(id, { status: "running" });
      const receipt = adapterState.get().runReceipts.get(runId);
      if (!receipt) return resErr(id, "NOT_FOUND", "Run does not exist.");
      return resOk(id, { status: receipt.status === "completed" ? "ok" : "error" });
    }

    case "exec.approval.resolve": {
      const error = await approvals.resolve(p.id, p.decision);
      return error ? resErr(id, error.code, error.message) : resOk(id, { ok: true });
    }

    case "status": {
      const byAgent = [...agentRegistry.keys()].map((agentId) => {
        const key = `agent:${agentId}:${MAIN_KEY}`;
        const last = getHistory(key).at(-1);
        return { agentId, recent: last ? [{ key, updatedAt: last.timestamp ?? null }] : [] };
      });
      return resOk(id, { sessions: { recent: byAgent.flatMap((agent) => agent.recent), byAgent } });
    }

    case "models.list": {
      const models = await fetchHermesModels();
      return resOk(id, { models: (models.length ? models : [HERMES_MODEL]).map((id) => ({ id, name: id, provider: "hermes", reasoning: false })) });
    }

    default:
      return resErr(id, "UNSUPPORTED", "This method is unavailable on the standalone adapter.");
  }
}

// ---------------------------------------------------------------------------
// WebSocket server
// ---------------------------------------------------------------------------

async function startAdapter() {
  if (isPublicHost(ADAPTER_HOST) && !ADAPTER_TOKEN) {
    throw new Error("HERMES_ADAPTER_TOKEN is required for a non-loopback HERMES_ADAPTER_HOST.");
  }
  const apiUrl = new URL(HERMES_API_URL);
  if (!["http:", "https:"].includes(apiUrl.protocol) || apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
    throw new Error("HERMES_API_URL must be an HTTP(S) URL without credentials, a query, or a fragment.");
  }
  const defaultStateDirectory = path.join(HOME, ".hermes");
  adapterState = await openAdapterState({
    directory: process.env.HERMES_ADAPTER_STATE_DIR?.trim() || defaultStateDirectory,
    legacyHistory: path.join(defaultStateDirectory, "hermes3d-history.json"),
    defaultAgent,
    warn: (message) => console.warn(`[hermes-adapter] ${message}`),
  });
  if (TEAM_RUNS_ENABLED) {
    const configuredTimeout = Number(process.env.HERMES_ADAPTER_TEAM_TIMEOUT_MS);
    const timeoutMs = Number.isSafeInteger(configuredTimeout) && configuredTimeout >= 100 && configuredTimeout <= 1_200_000
      ? configuredTimeout : 300_000;
    teamRuns = createTeamRuns({
      state: adapterState,
      defaultAgentId: AGENT_ID,
      timeoutMs,
      sessionKeyFor: (agentId) => `agent:${agentId}:${MAIN_KEY}`,
      isBusy: (agentId) => busyAgents.has(agentId),
      newRunId: randomId,
      runFingerprint,
      async startMember({ runId, sessionKey, agentId, agent, message }, teamRunId, parentSignal) {
        const run = beginRun({ runId, sessionKey, agentId, teamRunId, parentSignal });
        await runDelegatedTurn(run, agent, message);
      },
      redact: redactSecrets,
      warn: (message) => console.warn(`[hermes-adapter] ${message}`),
    });
  }
  const httpServer = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Hermes Gateway Adapter – OK\n");
  });

  const wss = new WebSocketServer({ server: httpServer, maxPayload: 2_000_000 });
  wss.on("error", (err) => {
    if (err.code !== "EADDRINUSE") console.error("[hermes-adapter] Server error:", sanitizeErrorMessage(err));
  });

  wss.on("connection", (ws) => {
    let connected = false;
    let globalSeq = 0;

    const send = (frame) => {
      if (ws.readyState === ws.OPEN) {
        try { ws.send(JSON.stringify(frame)); }
        catch (e) { console.error("[hermes-adapter] send error:", sanitizeErrorMessage(e)); }
      }
    };

    // Register this connection's send function for broadcasts
    const sendEventFn = (frame) => {
      send(frame.type === "event" ? { ...frame, seq: globalSeq++ } : frame);
    };

    send({ type: "event", event: "connect.challenge", payload: { nonce: randomId() } });

    ws.on("message", async (raw) => {
      let frame;
      try { frame = JSON.parse(raw.toString("utf8")); } catch { return; }
      if (!frame || typeof frame !== "object" || frame.type !== "req") return;
      const { id, method, params } = frame;
      if (typeof id !== "string" || typeof method !== "string") return;

      if (method === "connect") {
        if (ADAPTER_TOKEN && !safeCompare(params?.auth?.token, ADAPTER_TOKEN)) {
          connected = false;
          activeSendEventFns.delete(sendEventFn);
          send(resErr(id, "unauthorized", "Gateway token is invalid."));
          ws.close(1008, "unauthorized");
          return;
        }
        connected = true;
        activeSendEventFns.add(sendEventFn);
        const allAgents = [...adapterState.get().agentRegistry.values()].map((a) => ({ agentId: a.id, name: a.name, isDefault: a.id === AGENT_ID }));
        send({
          type: "res", id, ok: true,
          payload: {
            type: "hello-ok", protocol: 3,
            adapterType: "hermes",
            ...(teamRuns ? { teamRunConnectionScope } : {}),
            features: { methods: ADAPTER_METHODS, events: [
              "chat", "agent", "presence", "exec.approval.requested", "exec.approval.resolved",
            ] },
            snapshot: { health: { agents: allAgents, defaultAgentId: AGENT_ID },
              sessionDefaults: { mainKey: MAIN_KEY } },
            auth: { role: "operator", scopes: ["operator.admin","operator.approvals"] },
            policy: { tickIntervalMs: 30000 },
          },
        });
        approvals.replay(sendEventFn);
        return;
      }

      if (!connected) { send(resErr(id, "not_connected", "Send connect first.")); return; }

      try {
        const response = await handleMethod(method, params, id);
        send(response);
      } catch (err) {
        const message = sanitizeErrorMessage(err);
        console.error(`[hermes-adapter] Error handling ${method}:`, message);
        send(resErr(id, "internal_error", message || "Internal error"));
      }
    });

    ws.on("close", () => activeSendEventFns.delete(sendEventFn));
    ws.on("error", (err) => {
      console.error("[hermes-adapter] WebSocket error:", sanitizeErrorMessage(err));
      activeSendEventFns.delete(sendEventFn);
    });
  });

  httpServer.listen(ADAPTER_PORT, ADAPTER_HOST, () => {
    const host = ADAPTER_HOST.includes(":") ? "[" + ADAPTER_HOST + "]" : ADAPTER_HOST;
    console.log(`\n[hermes-adapter] ✓ Listening on ws://${host}:${httpServer.address().port}`);
    console.log(`[hermes-adapter] ✓ Forwarding to Hermes API at ${HERMES_API_URL}`);
    console.log(`[hermes-adapter] ✓ Model: ${HERMES_MODEL}`);
    console.log(`[hermes-adapter] ✓ Multi-agent orchestration: ENABLED`);
  });

  httpServer.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`[hermes-adapter] Port ${ADAPTER_PORT} in use. Set HERMES_ADAPTER_PORT to change it.`);
    } else {
      console.error("[hermes-adapter] Server error:", sanitizeErrorMessage(err));
    }
    process.exit(1);
  });
}

startAdapter().catch((error) => {
  console.error("[hermes-adapter] Startup failed:", sanitizeErrorMessage(error));
  process.exitCode = 1;
});
