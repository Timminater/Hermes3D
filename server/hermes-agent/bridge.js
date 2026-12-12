/**
 * Translates the Hermes3D gateway protocol into hermes-agent's JSON-RPC 2.0 API.
 *
 * hermes-agent has no server that speaks the Hermes3D protocol — that protocol
 * came from OpenClaw. Rather than run a separate adapter process, this module
 * presents a virtual upstream to `gateway-proxy.js`: it exposes the small slice
 * of the `ws` WebSocket surface the proxy actually uses (`readyState`, `send`,
 * `close`, `terminate`, and the open/message/close/error events), so the proxy's
 * connect handling and lifecycle stay untouched.
 *
 * Hermes3D talks in agents and session keys; hermes-agent talks in runtime
 * and stored session IDs. Each discovered Hermes profile owns its chats and
 * model inventory. Sessions are created or resumed on first use.
 */

const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const { normalizeModelCatalog, selectCatalogModel, isEffectiveModel } = require("./model-catalog");
const { createApprovalRouter } = require("./approvals");

const { HermesAgentJsonRpcClient, redactUrl } = require("./jsonrpc-client");
const { createOfficeSpeechSubscriber } = require("./office-speech");
const { kanbanRequest } = require("./kanban");
const { HermesHttpError, requestHermesJson } = require("./http");
const { subscribeKanbanActivity, resolveKanbanActivityIntervalMs, KANBAN_ACTIVITY_LEASE_MS } = require("./kanban-activity");
const { createNativeTasks } = require("./native-tasks");
const { createNativeCron } = require("./native-cron");
const { createCronReceipts } = require("./cron-receipts");
const { createHermesProfileApi, profileRows } = require("./profile-api");
const { backendIdentity, UncertainHermesWrite } = require("./replay");

/** Mirrors the numeric WebSocket readyState constants the proxy compares against. */
const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 3;

const AGENT_ID = "hermes";
const AGENT_NAME = "Hermes";
const MAIN_KEY = "main";
const MAIN_SESSION_TITLE = "Hermes3D";
const MAIN_SESSION_KEY = `agent:${AGENT_ID}:${MAIN_KEY}`;

/** hermes-agent's `session.create` / `session.resume` can be slow on a cold profile. */
const SESSION_RPC_TIMEOUT_MS = 60_000;
const NATIVE_RUN_EVENTS = new Set([
  "message.start", "message.delta", "message.complete", "tool.start", "tool.complete",
  "reasoning.delta", "thinking.delta", "status.update", "error", "session.usage",
  "subagent.start", "subagent.complete",
]);

/**
 * The slice of the `ws` WebSocket surface `gateway-proxy.js` relies on.
 *
 * @typedef {import("node:events").EventEmitter & {
 *   readyState: number,
 *   send: (raw: string) => void,
 *   close: (code?: number, reason?: string) => void,
 *   terminate: () => void,
 * }} HermesAgentUpstream
 */

const resOk = (id, payload) => ({ type: "res", id, ok: true, payload: payload ?? {} });
const resErr = (id, code, message) => ({ type: "res", id, ok: false, error: { code, message } });

const asString = (value, fallback = "") =>
  typeof value === "string" && value.trim() ? value.trim() : fallback;

// The canonical gateway reports output tokens for the current turn alongside its
// cumulative counters. Keep the candidate only when the terminal frame agrees
// with that same usage snapshot.
const readReplyUsage = (payload) => {
  const { last_turn_tokens: tokens, usage } = payload ?? {};
  if (!Number.isSafeInteger(tokens) || tokens <= 0 || !Number.isSafeInteger(usage?.output) ||
    tokens > usage.output || !Number.isSafeInteger(usage.total) || usage.total < usage.output ||
    !Number.isSafeInteger(usage.calls) || usage.calls <= 0) return null;
  return { tokens, output: usage.output, total: usage.total, calls: usage.calls };
};

const errorMessage = (err) => {
  if (!err) return "hermes-agent request failed";
  if (typeof err === "string") return err;
  return err.message || String(err);
};

/** hermes-agent history rows use `text`; Hermes3D expects `content`. */
const toHermes3dMessages = (messages) => {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant"))
    .map((m) => ({
      role: m.role,
      content: typeof m.text === "string" ? m.text : m.content ?? "",
      ...(typeof m.timestamp === "number" ? { timestamp: m.timestamp < 1e12 ? m.timestamp * 1000 : m.timestamp } : {}),
    }));
};

const parseTimestampMs = (value) => {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
};

const DURATION_UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/**
 * hermes-agent stores a schedule as one string; Hermes3D wants a tagged union.
 *
 * The string is a 5-field cron expression, a duration such as "30m", or an ISO
 * timestamp for a one-shot job.
 */
const toHermes3dSchedule = (raw, timezone) => {
  if (raw?.kind === "once" && parseTimestampMs(raw.run_at) !== undefined) return { kind: "at", at: raw.run_at };
  if (raw?.kind === "interval" && Number.isFinite(raw.minutes) && raw.minutes > 0) {
    return { kind: "every", everyMs: raw.minutes * 60_000 };
  }
  if (raw?.kind === "cron" && asString(raw.expr)) {
    return { kind: "cron", expr: raw.expr, ...(timezone ? { tz: timezone } : {}) };
  }
  const value = asString(raw);
  if (!value) return { kind: "cron", expr: "" };

  const duration = /^every\s+(\d+)\s*([smhd])$/i.exec(value) || /^(\d+)\s*([smhd])$/i.exec(value);
  if (duration) {
    const unit = DURATION_UNIT_MS[duration[2].toLowerCase()];
    if (unit) return { kind: "every", everyMs: Number(duration[1]) * unit };
  }

  if (value.split(/\s+/).length === 5) return { kind: "cron", expr: value };

  const at = parseTimestampMs(value);
  if (at !== undefined) return { kind: "at", at: value };

  return { kind: "cron", expr: value };
};

const CRON_STATUSES = new Set(["ok", "error", "skipped"]);

/**
 * Translate hermes-agent cron rows into Hermes3D's `CronJobSummary`.
 *
 * The two shapes disagree on nearly every field: hermes-agent uses `job_id`, a
 * schedule string, `prompt_preview`, ISO timestamps, and a `state` *string*,
 * while Hermes3D expects `id`, a schedule object, a `payload` object, epoch
 * milliseconds, and a `state` object. Forwarding the raw rows crashes the
 * office task board, which reads `job.payload.kind` unguarded.
 */
const toHermes3dCronJobs = (jobs, agentId = AGENT_ID) => {
  if (!Array.isArray(jobs)) return [];
  return jobs
    .filter((job) => job && typeof job === "object")
    .map((job) => {
      const nextRunAtMs = parseTimestampMs(job.next_run_at);
      const lastRunAtMs = parseTimestampMs(job.last_run_at);
      const lastStatus = asString(job.last_status).toLowerCase();
      const lastError = asString(job.last_error) || asString(job.last_fire_error) || asString(job.last_delivery_error);
      const message =
        asString(job.prompt) || asString(job.prompt_preview) || asString(job.name) || "Scheduled job";

      return {
        id: asString(job.job_id) || asString(job.id),
        name: asString(job.name) || asString(job.job_id) || "Scheduled job",
        agentId,
        description: asString(job.prompt_preview) || undefined,
        enabled: job.enabled !== false,
        updatedAtMs: parseTimestampMs(job.updated_at) ?? lastRunAtMs ?? parseTimestampMs(job.created_at) ?? nextRunAtMs ?? 0,
        schedule: toHermes3dSchedule(job.schedule, job.timezone),
        sessionTarget: "isolated",
        wakeMode: "next-heartbeat",
        payload: { kind: "agentTurn", message, ...(job.model ? { model: job.model } : {}) },
        deleteAfterRun: job.repeat?.times === 1,
        state: {
          ...(nextRunAtMs !== undefined ? { nextRunAtMs } : {}),
          ...(lastRunAtMs !== undefined ? { lastRunAtMs } : {}),
          ...(asString(job.state).toLowerCase() === "running"
            ? { runningAtMs: Date.now() }
            : {}),
          ...(CRON_STATUSES.has(lastStatus) ? { lastStatus } : {}),
          ...(lastError ? { lastError } : {}),
        },
        delivery: { mode: asString(job.deliver) && !["none", "local"].includes(job.deliver) ? "announce" : "none" },
      };
    })
    .filter((job) => job.id);
};

/** Used when the backend predates `profiles.list` or the call fails. */
const fallbackAgent = () => ({
  id: AGENT_ID,
  name: AGENT_NAME,
  workspace: "",
  identity: { name: AGENT_NAME, emoji: "🤖" },
  role: "",
  profile: "",
});

/** Title-case a profile directory name for display ("allan" -> "Allan"). */
const toDisplayName = (name) =>
  name ? name.charAt(0).toUpperCase() + name.slice(1) : "";

/**
 * Turn hermes-agent's profile list into Hermes3D agents.
 *
 * A profile is the backend's unit of identity — its own model, skills, memory
 * and sessions — which is exactly what Hermes3D calls an agent. Collapsing them
 * into one entry hides the operator's whole fleet, so each profile gets a desk.
 *
 * The `profile` field is what routes sessions back; the default profile carries
 * an empty string because omitting `profile` means "launch profile" upstream.
 */
const toHermes3dAgents = (profiles) => {
  if (!Array.isArray(profiles)) return [];
  const agents = profiles
    .filter((p) => p && typeof p === "object" && asString(p.name))
    .map((p) => {
      const name = asString(p.name);
      const isDefault = p.is_default === true;
      const display = asString(p.display_name) || toDisplayName(name);
      // The long profile descriptions read as a role ("Allan — technical
      // planner…"); keep the part after the dash so the desk label stays short.
      const description = asString(p.description);
      const role = description.includes("—")
        ? description.split("—").slice(1).join("—").trim()
        : description;
      return {
        id: name,
        name: display,
        workspace: asString(p.path),
        identity: { name: display, emoji: isDefault ? "🤖" : "🧑‍💻" },
        role,
        model: asString(p.model),
        provider: asString(p.provider),
        isDefault,
        profile: name,
      };
    });
  return agents;
};

const resolveDefaultAgentId = (agents) => {
  const explicit = agents.find((a) => a.isDefault);
  return explicit?.id ?? agents[0]?.id ?? AGENT_ID;
};

function createHermesAgentUpstream(options) {
  const {
    url,
    token,
    handshakeTimeoutMs,
    kanbanActivityIntervalMs = resolveKanbanActivityIntervalMs(),
    capabilityProbeTimeoutMs = 1_500,
    cronStateDir,
    log = () => {},
    logError = () => {},
  } = options || {};

  const upstream = /** @type {HermesAgentUpstream} */ (new EventEmitter());
  upstream.readyState = CONNECTING;

  let client;
  try {
    client = new HermesAgentJsonRpcClient({ url, token, handshakeTimeoutMs, log });
  } catch (err) {
    // Defer so the caller can attach listeners before the failure lands.
    setImmediate(() => upstream.emit("error", err));
    upstream.readyState = CLOSED;
    upstream.send = () => {};
    upstream.close = () => {};
    upstream.terminate = () => {};
    return upstream;
  }

  /** sessionKey -> { runtimeId, storedId, title } */
  const sessions = new Map();
  const sessionLoads = new Map();
  const sessionCreationIds = new Map();
  const submissions = new Map();
  const completedNativeRuns = new Set();
  const recoveringSessions = new Map();
  const modelMutations = new Set();
  const resetAttempts = new Map();
  /** runtime session id -> sessionKey */
  const sessionKeyByRuntimeId = new Map();
  /**
   * Hermes3D agents, one per hermes-agent profile.
   *
   * Profiles are the backend's fleet: each is a fully isolated instance with
   * its own model, skills, memory, and session store. Resolved once at connect
   * because the set only changes when the operator creates or deletes one.
   */
  let agentRoster = [fallbackAgent()];
  let defaultAgentId = AGENT_ID;
  let rosterKnown = false;
  let stopKanbanActivity;
  const observedOfficeRuns = new Map();
  let remoteCapabilities = new Set();
  const requireAgent = (agentId) => {
    const agent = agentRoster.find((entry) => entry.id === agentId);
    if (!rosterKnown || !agent) throw new Error("Unknown Hermes profile.");
    return agent;
  };
  const apiOptions = () => ({ wsUrl: url, token });
  const profileRequest = (path, options) => requestHermesJson({ ...apiOptions(), path, ...options });
  const profileApi = createHermesProfileApi(profileRequest);
  const probeOptions = { timeoutMs: capabilityProbeTimeoutMs };
  const profileProbe = createHermesProfileApi((path, options) => profileRequest(path, { ...options, ...probeOptions }));
  const kanban = (path, options) => kanbanRequest({ ...apiOptions(), path, ...options });
  const tasks = createNativeTasks(kanban, backendIdentity(url, token));
  const kanbanMonitorLifetime = new AbortController();
  let readingKanbanMonitor = false;
  const cron = createNativeCron({
    api: profileApi, roster: () => agentRoster, requireAgent,
    receipts: createCronReceipts(url, cronStateDir), mapJobs: toHermes3dCronJobs,
  });
  let canonicalSessions = false;
  let canMutateModel = false;
  /** Optional feed of turns driven from other clients; see ./office-speech.js. */
  let officeSpeech = null;
  /** runId -> { sessionKey, runtimeId, buffer, aborted } */
  const activeRuns = new Map();
  /** sessionKey -> runId, so session-scoped events find their run. */
  const runBySessionKey = new Map();
  /** sessionKey -> subagent id -> parent runId */
  const subagentsBySession = new Map();

  let seq = 0;
  let closed = false;

  const emitFrame = (frame) => {
    if (closed) return;
    upstream.emit("message", JSON.stringify(frame));
  };

  const emitEvent = (event, payload) => {
    emitFrame({ type: "event", event, seq: seq++, payload });
  };

  const emitChat = (runId, sessionKey, state, extra) => {
    emitEvent("chat", { runId, sessionKey, state, source: "hermes-agent", ...extra });
  };

  const emitSubagentCount = (sessionKey, children) => {
    const count = children?.size ?? 0;
    if (!count) subagentsBySession.delete(sessionKey);
    emitEvent("office.subagents", { sessionKey, count });
  };

  const startSubagent = (sessionKey, childId, runId) => {
    let children = subagentsBySession.get(sessionKey);
    if (children?.has(childId)) return;
    if (!children) {
      children = new Map();
      subagentsBySession.set(sessionKey, children);
    }
    children.set(childId, runId);
    emitSubagentCount(sessionKey, children);
  };

  const clearSubagents = (sessionKey, runId) => {
    const children = subagentsBySession.get(sessionKey);
    if (!children) return;
    const previousCount = children.size;
    for (const [childId, ownerRunId] of children) {
      if (!runId || ownerRunId === runId) children.delete(childId);
    }
    if (children.size !== previousCount) emitSubagentCount(sessionKey, children);
  };

  const approvals = createApprovalRouter({ client, emitEvent });

  // --- session mapping ------------------------------------------------------

  const rememberSession = (sessionKey, result) => {
    const runtimeId = asString(result?.session_id);
    if (!runtimeId) throw new Error("hermes-agent did not return a session id.");
    const entry = {
      runtimeId,
      storedId: asString(result?.stored_session_id) || asString(result?.session_key),
      title: asString(result?.info?.title) || asString(result?.title),
      model: asString(result?.info?.model),
      provider: asString(result?.info?.provider),
      subscriptionId: asString(result?.subscription_id),
      executionGeneration: result?.execution_generation,
      replayEpoch: asString(result?.replay_epoch),
    };
    const prior = sessions.get(sessionKey);
    if (prior?.replayEpoch === entry.replayEpoch) entry.lastSeq = prior?.lastSeq;
    if (entry.lastSeq === undefined && Number.isInteger(result?.last_sequence)) entry.lastSeq = result.last_sequence;
    if (prior && (prior.runtimeId !== runtimeId || prior.storedId !== entry.storedId)) {
      sessionKeyByRuntimeId.delete(prior.runtimeId);
    }
    if (prior && (prior.runtimeId !== runtimeId || prior.storedId !== entry.storedId ||
      prior.replayEpoch !== entry.replayEpoch)) {
      clearSubagents(sessionKey);
      const run = activeRuns.get(runBySessionKey.get(sessionKey));
      if (run) run.replyUsage = null;
    }
    sessions.set(sessionKey, entry);
    const existingKey = sessionKeyByRuntimeId.get(runtimeId);
    if (!existingKey || parseSessionKey(sessionKey).tail === MAIN_KEY) {
      sessionKeyByRuntimeId.set(runtimeId, sessionKey);
    }
    const mappedKey = sessionKeyByRuntimeId.get(runtimeId);
    for (const prompt of Array.isArray(result?.prompts) ? result.prompts : []) {
      if (prompt?.kind === "approval") openApproval(mappedKey, entry, prompt);
    }
    if (result?.pending_approval?.request_id) openApproval(mappedKey, entry, result.pending_approval);
    if (result?.running && entry.subscriptionId && Number.isInteger(entry.executionGeneration) && !runBySessionKey.has(mappedKey)) {
      const admission = (Array.isArray(result.pending) ? result.pending : [])
        .find((row) => row?.status === "started" && row.execution_generation === entry.executionGeneration);
      handleNativeEvent("message.start", runtimeId, { submission_id: admission?.input_id }, {
        profile: profileForAgent(parseSessionKey(mappedKey).agentId),
        execution_generation: entry.executionGeneration, admission_id: admission?.admission_id,
      });
    }
    for (const request of Array.isArray(result?.open_requests) ? result.open_requests : []) {
      if (request?.method === "approval") openApproval(mappedKey, entry, request.params, request.id);
    }
    return entry;
  };

  /**
   * Split `agent:<agentId>:<tail>` into the agent and the stored session id.
   */
  const parseSessionKey = (sessionKey) => {
    const match = /^agent:([^:]+):(.+)$/.exec(sessionKey);
    if (!match) throw new Error("An agent-scoped Hermes session key is required.");
    return { agentId: match[1], tail: match[2] };
  };

  /**
   * The `profile` value to send upstream for an agent.
   *
   * A discovered name is explicit even for the default profile. A backend
   * without profile discovery can only address its launch profile.
   */
  const profileForAgent = (agentId) => {
    const agent = agentRoster.find((a) => a.id === agentId);
    if (!agent) throw new Error(`Unknown Hermes profile: ${agentId}`);
    return asString(agent.profile);
  };

  /** Main session of whichever agent is default; the roster is known only at runtime. */
  const defaultMainKey = () => `agent:${defaultAgentId}:${MAIN_KEY}`;

  const scopeForAgent = (agentId) => {
    const profile = profileForAgent(agentId);
    return profile ? { profile } : {};
  };

  const listStoredSessions = async (agentId, limit, title) => {
    const selection = title ? { title } : { limit, ...(canonicalSessions ? { scope: "stored" } : {}) };
    const result = await client.request("session.list", { ...scopeForAgent(agentId), ...selection });
    if (!Array.isArray(result?.sessions)) throw new Error("Hermes returned an invalid session list.");
    return result.sessions.filter((row) => asString(row?.id || row?.session_id));
  };

  const createSession = (scope, requestId) => client.request("session.create", {
    title: MAIN_SESSION_TITLE, ...scope,
    ...(canonicalSessions ? { request_id: requestId, source: "gui" } : { idempotency_key: requestId, source: "desktop" }),
  }, SESSION_RPC_TIMEOUT_MS);

  const findTitledMain = (rows) => rows.find((row) => row.title === MAIN_SESSION_TITLE &&
    (!row.source || ["desktop", "gui", "local"].includes(row.source)));
  const resumeOwnedMain = async (scope) => {
    try {
      return await client.request("session.resume", { title: MAIN_SESSION_TITLE, omit_messages: true, ...scope }, SESSION_RPC_TIMEOUT_MS);
    } catch (error) {
      if (error?.data?.reason === "not_found" || error?.code === 4007) return null;
      throw error;
    }
  };
  const storedRowId = (row) => asString(row?.id || row?.session_id);

  const ensureSession = async (sessionKey, create = true) => {
    const pending = sessionLoads.get(sessionKey);
    if (pending) {
      const entry = await pending;
      if (entry || !create) return entry;
      return ensureSession(sessionKey, create);
    }
    const existing = sessions.get(sessionKey);
    if (existing) return existing;
    const load = (async () => {
      const { agentId, tail } = parseSessionKey(sessionKey);
      const scope = scopeForAgent(agentId);
      let storedId = tail;
      if (tail === MAIN_KEY) {
        // The stored picker also lists messaging and other clients' histories.
        // Use the profile's Studio title, which also resolves hidden reset drafts.
        if (canonicalSessions) {
          const owned = await resumeOwnedMain(scope);
          if (owned) return rememberSession(sessionKey, owned);
          storedId = "";
        } else {
          const row = findTitledMain(await listStoredSessions(agentId, 100, MAIN_SESSION_TITLE));
          storedId = asString(row?.resolved_id) || storedRowId(row);
        }
      }
      if (storedId) {
        const result = await client.request("session.resume", { session_id: storedId, omit_messages: true, ...scope }, SESSION_RPC_TIMEOUT_MS);
        return rememberSession(sessionKey, { stored_session_id: storedId, ...result });
      }
      if (!create) return null;
      const requestId = sessionCreationIds.get(sessionKey) ?? randomUUID();
      sessionCreationIds.set(sessionKey, requestId);
      const result = await createSession(scope, requestId);
      sessionCreationIds.delete(sessionKey);
      return rememberSession(sessionKey, result);
    })();
    sessionLoads.set(sessionKey, load);
    try {
      return await load;
    } finally {
      sessionLoads.delete(sessionKey);
    }
  };

  const readSessionHistory = async (key) => {
    const entry = await ensureSession(key, false);
    if (!entry) return [];
    const scope = scopeForAgent(parseSessionKey(key).agentId);
    // Canonical resume is the transcript projection and carries pending prompts.
    // Legacy session.history is addressed to its attached runtime instance.
    const result = entry.subscriptionId
      ? await client.request("session.resume", { session_id: entry.storedId, ...scope }, SESSION_RPC_TIMEOUT_MS)
      : await client.request("session.history", { session_id: entry.runtimeId });
    if (!Array.isArray(result?.messages)) throw new Error("Hermes returned no session transcript.");
    if (entry.subscriptionId) rememberSession(key, result);
    return toHermes3dMessages(result.messages);
  };

  // --- upstream event fan-out ----------------------------------------------

  const openApproval = (sessionKey, entry, payload, serverRequestId) => {
    const { agentId } = parseSessionKey(sessionKey);
    const canonical = asString(payload?.prompt_id);
    approvals.open(sessionKey, agentId, canonical ? entry.storedId : entry.runtimeId,
      payload, canonical || entry.subscriptionId ? scopeForAgent(agentId) : {}, serverRequestId);
  };

  const eventSessionKey = (sessionId, frameProfile) => {
    if (frameProfile) {
      const matching = [...sessions].find(([key, entry]) =>
        profileForAgent(parseSessionKey(key).agentId) === frameProfile &&
        (entry.runtimeId === sessionId || entry.storedId === sessionId));
      if (matching) return matching[0];
      return null;
    }
    const key = sessionKeyByRuntimeId.get(sessionId);
    if (key) return key;
    const keys = [...sessions].filter(([, entry]) => entry.storedId === sessionId);
    return keys.length === 1 ? keys[0][0] : null;
  };

  client.on("server_request", (method, id, params) => {
    if (method !== "approval") {
      client.respondUnsupported(id);
      return;
    }
    const key = eventSessionKey(params?.session_id, params?.profile);
    if (key) openApproval(key, sessions.get(key), params, id);
  });

  const retireRun = (runId, run, keepSubagents = false) => {
    if (!keepSubagents) clearSubagents(run.sessionKey, runId);
    for (const nativeId of run.nativeIds) completedNativeRuns.add(`${run.sessionKey}:${nativeId}`);
    while (completedNativeRuns.size > 1024) completedNativeRuns.delete(completedNativeRuns.values().next().value);
    activeRuns.delete(runId);
    if (runBySessionKey.get(run.sessionKey) === runId) runBySessionKey.delete(run.sessionKey);
  };

  const recoverNativeEvents = async (sessionKey, entry) => {
    if (!entry.subscriptionId || recoveringSessions.has(sessionKey)) return;
    const queued = [];
    recoveringSessions.set(sessionKey, queued);
    clearSubagents(sessionKey);
    const interruptedRun = activeRuns.get(runBySessionKey.get(sessionKey));
    if (interruptedRun) interruptedRun.replyUsage = null;
    const scope = scopeForAgent(parseSessionKey(sessionKey).agentId);
    try {
      // Hermes retires the subscriber if its live fan-out overflows. Re-attach
      // first, then bridge the old cursor to the replacement subscription.
      const snapshot = await client.request("session.resume", { session_id: entry.storedId, ...scope }, SESSION_RPC_TIMEOUT_MS);
      if (sessions.get(sessionKey) !== entry) return;
      const attached = rememberSession(sessionKey, snapshot);
      const replay = await client.request("session.events.since", {
        session_id: attached.storedId, ...scope,
        last_sequence: entry.lastSeq ?? 0, ...(entry.replayEpoch ? { replay_epoch: entry.replayEpoch } : {}),
      }, SESSION_RPC_TIMEOUT_MS);
      if (!replay?.snapshot_required && !replay?.truncated && Array.isArray(replay?.events)) {
        recoveringSessions.delete(sessionKey);
        for (const event of replay.events) {
          if (event.type !== "session.replay_gap") handleNativeEvent(event.type, event.session_id, event.payload, { ...event, ...scope });
        }
      } else {
        // The transcript is authoritative across an unrecoverable gap. If the
        // known admission already settled, obtain its exact result and close it.
        attached.lastSeq = snapshot.last_sequence;
        const runId = runBySessionKey.get(sessionKey);
        const run = activeRuns.get(runId);
        if (run?.admissionId && !snapshot.pending?.some((row) => row.admission_id === run.admissionId)) {
          const receipt = await client.request("prompt.receipt", {
            session_id: attached.storedId, admission_id: run.admissionId, include_result: true, ...scope,
          }, SESSION_RPC_TIMEOUT_MS);
          if (receipt?.status === "terminal") {
            recoveringSessions.delete(sessionKey);
            handleNativeEvent("message.complete", attached.runtimeId, {
              text: asString(receipt.result?.final_response, run.buffer), status: receipt.outcome,
              error: receipt.result?.error,
            }, { admission_id: run.admissionId, execution_generation: run.generation, ...scope });
          }
        }
      }
    } catch (error) {
      log(`[hermes-agent] replay recovery failed: ${errorMessage(error)}`);
    } finally {
      recoveringSessions.delete(sessionKey);
      for (const event of queued) handleNativeEvent(...event);
    }
  };

  const handleNativeEvent = (type, runtimeSessionId, payload, frame) => {
    const sessionKey = eventSessionKey(runtimeSessionId, frame?.profile);
    if (!sessionKey) return;
    const entry = sessions.get(sessionKey);
    if (type === "session.replay_gap") {
      void recoverNativeEvents(sessionKey, entry);
      return;
    }
    const recovering = recoveringSessions.get(sessionKey);
    if (recovering) {
      if (recovering.length < 512) recovering.push([type, runtimeSessionId, payload, frame]);
      return;
    }
    if (type === "approval.request") {
      openApproval(sessionKey, entry, { execution_generation: frame?.execution_generation, ...payload });
      return;
    }
    if (type === "approval.settled" || type === "request.cancel") {
      approvals.cancel(sessionKey, payload);
      return;
    }
    let runId = runBySessionKey.get(sessionKey);
    let run = runId ? activeRuns.get(runId) : null;
    const admissionId = asString(frame?.admission_id || payload?.admission_id);
    const submissionId = asString(payload?.submission_id || payload?.persisted_turn?.submission_id);
    if (run?.awaitingReceipt) {
      if (run.delayedEvents.length < 512) run.delayedEvents.push([type, runtimeSessionId, payload, frame]);
      return;
    }
    if (frame?.replay_epoch && entry.replayEpoch && frame.replay_epoch !== entry.replayEpoch) return;
    if (Number.isInteger(frame?.seq)) {
      if (entry.lastSeq !== undefined && frame.seq <= entry.lastSeq) return;
      entry.lastSeq = frame.seq;
    }
    // session.info metadata can carry the last execution generation while a
    // new admission is queued. It must not fence that admission's live turn.
    if (!NATIVE_RUN_EVENTS.has(type)) return;
    const generation = frame?.execution_generation ?? payload?.execution_generation;
    const nativeIds = [admissionId, asString(payload?.turn_id), Number.isInteger(generation) ? `generation-${generation}` : ""].filter(Boolean);
    if (entry.subscriptionId && !nativeIds.length && (type === "subagent.start" || type === "subagent.complete")) {
      const childId = asString(payload?.subagent_id);
      if (!childId) return;
      if (type === "subagent.start") {
        // The native authority stamps detached children with the session's
        // private replay epoch without giving them a later turn's identity.
        if (entry.replayEpoch && frame?.replay_epoch === entry.replayEpoch && Number.isInteger(frame.seq)) {
          startSubagent(sessionKey, childId, null);
        }
      } else {
        const children = subagentsBySession.get(sessionKey);
        if (children?.delete(childId)) emitSubagentCount(sessionKey, children);
      }
      return;
    }
    if (run?.status === "queued" && run.admissionId && admissionId !== run.admissionId) return;
    if (nativeIds.some((nativeId) => completedNativeRuns.has(`${sessionKey}:${nativeId}`))) return;
    if (run && ((admissionId && run.admissionId && admissionId !== run.admissionId) ||
      (Number.isInteger(generation) && Number.isInteger(run.generation) && generation !== run.generation))) return;
    if (!run && nativeIds.length && ["message.start", "message.delta", "message.complete", "tool.start",
      "reasoning.delta", "thinking.delta"].includes(type)) {
      runId = submissionId || `hermes:${sessionKey}:${nativeIds[0]}`;
      run = { sessionKey, entry, buffer: "", aborted: false, nativeIds: new Set(), admissionId, generation };
      activeRuns.set(runId, run);
      runBySessionKey.set(sessionKey, runId);
      if (["tool.start", "reasoning.delta", "thinking.delta"].includes(type)) {
        emitChat(runId, sessionKey, "delta", { message: { role: "assistant", content: "" } });
      }
    }
    if (run) {
      for (const nativeId of nativeIds) run.nativeIds.add(nativeId);
      if (Number.isInteger(generation)) {
        run.generation = generation;
        run.status = "started";
      }
    }

    switch (type) {
      case "message.start":
        if (run && !run.buffer) emitChat(runId, sessionKey, "delta", { message: { role: "assistant", content: "" } });
        return;

      case "session.usage":
        if (run && !run.aborted && entry.subscriptionId && nativeIds.length) {
          run.replyUsage = readReplyUsage(payload);
        }
        return;

      case "subagent.start":
      case "subagent.complete": {
        const childId = asString(payload?.subagent_id);
        if (!run || run.aborted || !childId || (entry.subscriptionId && !nativeIds.length)) return;
        const children = subagentsBySession.get(sessionKey);
        if (type === "subagent.complete") {
          (run.settledSubagents ??= new Set()).add(childId);
          if (children?.get(childId) === runId && children.delete(childId)) emitSubagentCount(sessionKey, children);
        } else if (!run.settledSubagents?.has(childId)) startSubagent(sessionKey, childId, runId);
        return;
      }

      case "message.delta": {
        if (!run || run.aborted) return;
        const text = typeof payload?.text === "string" ? payload.text : "";
        if (!text) return;
        const segment = Number.isInteger(payload?.segment) ? payload.segment : 0;
        if (run.segment !== undefined && segment < run.segment) return;
        if (run.segment !== segment) {
          run.segment = segment;
          run.segmentLength = 0;
        }
        const offset = Number.isInteger(payload?.offset) ? payload.offset : run.segmentLength;
        const unseen = text.slice(Math.max(0, run.segmentLength - offset));
        if (!unseen) return;
        run.segmentLength = offset + text.length;
        run.buffer += unseen;
        emitChat(runId, sessionKey, "delta", {
          message: { role: "assistant", content: run.buffer },
        });
        return;
      }

      case "message.complete": {
        if (!run) return;
        const finalText =
          typeof payload?.text === "string" && payload.text ? payload.text : run.buffer;
        const aborted = run.aborted || ["cancelled", "aborted", "interrupted"].includes(payload?.status);
        const failed = ["error", "failed"].includes(payload?.status) || Boolean(payload?.error);
        if (aborted) {
          emitChat(runId, sessionKey, "aborted", {});
        } else if (failed) {
          emitChat(runId, sessionKey, "error", {
            errorMessage: asString(payload?.error, "hermes-agent reported an error"),
          });
        } else {
          const { replyUsage } = run;
          const finalUsage = payload?.usage;
          const outputTokens = replyUsage && nativeIds.length && replyUsage.total === finalUsage?.total &&
            replyUsage.output === finalUsage?.output && replyUsage.calls === finalUsage?.calls ? replyUsage.tokens : null;
          emitChat(runId, sessionKey, "final", {
            stopReason: "end_turn",
            message: { role: "assistant", content: finalText },
            ...(outputTokens !== null ? { outputTokens } : {}),
          });
          emitEvent("presence", {
            sessions: {
              recent: [{ key: sessionKey, updatedAt: Date.now() }],
              byAgent: [
                {
                  agentId: parseSessionKey(sessionKey).agentId,
                  recent: [{ key: sessionKey, updatedAt: Date.now() }],
                },
              ],
            },
          });
        }
        retireRun(runId, run, !aborted && !failed);
        return;
      }

      case "tool.start":
        if (!run) return;
        emitEvent("agent", {
          runId,
          sessionKey,
          stream: "tool",
          data: { phase: "start", name: asString(payload?.name), text: asString(payload?.context) },
        });
        return;

      case "tool.complete":
        if (!run) return;
        emitEvent("agent", {
          runId,
          sessionKey,
          stream: "tool",
          data: { phase: "complete", name: asString(payload?.name), text: asString(payload?.summary) },
        });
        return;

      case "reasoning.delta":
      case "thinking.delta":
        if (!run) return;
        emitEvent("agent", {
          runId,
          sessionKey,
          stream: "reasoning",
          data: { phase: "delta", text: typeof payload?.text === "string" ? payload.text : "" },
        });
        return;

      case "status.update":
        if (!run) return;
        emitEvent("agent", {
          runId,
          sessionKey,
          stream: "lifecycle",
          data: { phase: asString(payload?.kind, "status"), text: asString(payload?.text) },
        });
        return;

      case "error":
        if (!run || (entry.subscriptionId && !nativeIds.length)) return;
        emitChat(runId, sessionKey, "error", {
          errorMessage: asString(payload?.message, "hermes-agent reported an error"),
        });
        retireRun(runId, run);
        return;

      default:
    }
  };
  client.on("event", handleNativeEvent);

  // --- method dispatch ------------------------------------------------------

  const applyProfileRoster = (profiles) => {
    const mapped = toHermes3dAgents(profiles);
    if (!mapped.length) throw new Error("Hermes returned no profiles.");
    agentRoster = mapped;
    defaultAgentId = resolveDefaultAgentId(mapped);
    rosterKnown = true;
  };

  const loadAgentRoster = async () => {
    try {
      const result = await client.request("profiles.list", {}, 2_500);
      applyProfileRoster(profileRows(result));
    } catch {
      try { applyProfileRoster(await profileProbe.listProfiles()); }
      catch { log("[hermes-agent] profile discovery unavailable; using one chat desk."); }
    }
  };

  const discoverCapabilities = async () => {
    const optional = async (load, methods) => {
      try { return await load() ? methods : []; }
      catch { return []; }
    };
    const agent = agentRoster.find((entry) => entry.id === defaultAgentId);
    const detected = new Set((await Promise.all([
      optional(() => tasks.detect(probeOptions), ["tasks.list", "tasks.create", "tasks.update", "tasks.delete"]),
      ...(rosterKnown ? [
        optional(() => profileProbe.listProfiles(), ["agents.create", "agents.delete"]),
        optional(() => profileProbe.fileCapabilities(agent), ["agents.files.get", "agents.files.list", "agents.files.set"]),
        optional(() => profileProbe.skillStatus(agent), ["skills.status", "skills.update"]),
        optional(() => cron.listForAgent(agent, probeOptions), ["cron.list", "cron.add", "cron.update", "cron.remove", "cron.pause", "cron.resume", "cron.run"]),
      ] : []),
    ])).flat());
    if (detected.has("tasks.list") && tasks.supportsDetail()) detected.add("tasks.detail");
    if (detected.has("tasks.detail") && rosterKnown) detected.add("tasks.runMonitor");
    return detected;
  };

  const emitObservedActivity = (agentId, runId, source, phase, leaseMs, title) => {
    emitEvent("agent", {
      runId, sessionKey: `agent:${agentId}:${runId}`, stream: "lifecycle",
      data: { phase, source, leaseMs, ...(title ? { text: title } : {}) },
    });
  };

  const startKanbanActivity = () => {
    if (closed || stopKanbanActivity || !remoteCapabilities.has("tasks.list")) return;
    let previous = new Map();
    stopKanbanActivity = subscribeKanbanActivity({
      backend: backendIdentity(url, token), request: kanban, intervalMs: kanbanActivityIntervalMs, log,
      onSnapshot(snapshot) {
        const now = Date.now();
        const next = new Map(snapshot.filter((run) => now - run.observedAt < KANBAN_ACTIVITY_LEASE_MS &&
          agentRoster.some((agent) => agent.id === run.profile)).map((run) => [run.key, run]));
        for (const [runId, run] of previous) {
          if (!next.has(runId) || next.get(runId).profile !== run.profile) {
            emitObservedActivity(run.profile, runId, "kanban-activity", "end", 0);
          }
        }
        for (const [runId, run] of next) {
          emitObservedActivity(run.profile, runId, "kanban-activity", "start",
            KANBAN_ACTIVITY_LEASE_MS - (now - run.observedAt), run.title);
        }
        previous = next;
      },
    });
  };

  /**
   * Relay a turn published by the office bridge plugin.
   *
   * The plugin names the profile that spoke, and Hermes3D names each agent
   * after its profile, so the two line up directly. A turn from a profile this
   * connection does not know about is dropped rather than guessed at.
   */
  const handlePublishedTurn = (turn) => {
    const agent = agentRoster.find((a) => a.id === turn.profile);
    if (!agent) {
      log(`[office-speech] no agent for profile "${turn.profile}"; turn ignored`);
      return;
    }
    if (turn.kind === "agent.activity") {
      const runId = `office:${encodeURIComponent(agent.id)}:${encodeURIComponent(turn.runId || turn.sessionId)}`;
      const previous = observedOfficeRuns.get(runId);
      if (previous && (previous.atMs >= turn.atMs || (turn.runId && previous.phase !== "start"))) return;
      observedOfficeRuns.delete(runId);
      observedOfficeRuns.set(runId, { atMs: turn.atMs, phase: turn.phase });
      if (observedOfficeRuns.size > 256) observedOfficeRuns.delete(observedOfficeRuns.keys().next().value);
      emitObservedActivity(agent.id, runId, "office-activity", turn.phase, 90_000);
      return;
    }
    emitEvent("office.speech", {
      agentId: agent.id,
      name: agent.name,
      text: turn.text,
      atMs: turn.atMs,
      sessionId: turn.sessionId,
    });
  };

  const startOfficeSpeech = () => {
    if (officeSpeech) return;
    officeSpeech = createOfficeSpeechSubscriber({
      url,
      token,
      onTurn: handlePublishedTurn,
      log,
    });
  };

  const handleConnect = async (id) => {
    // Bound optional metadata probes separately from the interactive gateway.
    await Promise.all([
      loadAgentRoster(),
      // Legacy dispatch needs this registration before it sends interactive requests.
      client.request("client.capabilities", { server_requests: true }, 2_500).catch(() => {}),
    ]);
    // Only worth subscribing once the roster exists to map turns onto.
    remoteCapabilities = await discoverCapabilities();
    if (!closed) startOfficeSpeech();
    startKanbanActivity();
    const agents = agentRoster.map((a) => ({
      agentId: a.id,
      name: a.name,
      isDefault: a.id === defaultAgentId,
    }));
    return resOk(id, {
      type: "hello-ok",
      protocol: 3,
      // The client trusts this over the configured type once connected, so
      // report what the backend actually is — hermes-agent capabilities
      // (native kanban, profile fleet) hang off this detection.
      adapterType: "hermes-agent",
      nativeOperationScope: backendIdentity(url, ""),
      features: {
        methods: [
          "agents.list",
          "sessions.list",
          "sessions.preview",
          ...(canMutateModel ? ["sessions.patch"] : []),
          "sessions.reset",
          "chat.send",
          "chat.abort",
          "chat.history",
          "agent.wait",
          "status",
          "config.get",
          "exec.approval.resolve",
          "wake",
          "models.list",
          ...remoteCapabilities,
        ],
        events: ["chat", "agent", "presence", "office.speech", "exec.approval.requested", "exec.approval.resolved"],
      },
      snapshot: {
        health: { agents, defaultAgentId },
        sessionDefaults: { mainKey: MAIN_KEY },
      },
      auth: { role: "operator", scopes: ["operator.admin", "operator.approvals"] },
      policy: { tickIntervalMs: 30_000 },
    });
  };

  const handleMethod = async (method, params, id) => {
    const p = params || {};

    switch (method) {
      case "agents.list": {
        // A stand-up handoff must validate the target against today's roster.
        // A one-off read must not replace the connection's session routing table.
        let roster = agentRoster;
        if (p.refresh === true) {
          let profiles;
          try { profiles = profileRows(await client.request("profiles.list", {}, 2_500)); }
          catch { profiles = await profileApi.listProfiles(); }
          roster = toHermes3dAgents(profiles);
          if (!roster.length) throw new Error("Hermes returned no profiles.");
        }
        return resOk(id, {
          defaultId: resolveDefaultAgentId(roster),
          mainKey: MAIN_KEY,
          agents: roster.map(({ id: agentId, name, workspace, identity, role, model, provider }) => ({
            id: agentId,
            name,
            workspace,
            identity,
            role, model, modelProvider: provider,
          })),
        });
      }

      case "agents.create": {
        const agentId = await profileApi.createProfile(p.name);
        applyProfileRoster(await profileApi.listProfiles());
        const agent = requireAgent(agentId);
        return resOk(id, { agentId, name: agent.name, workspace: agent.workspace });
      }

      case "agents.delete": {
        const agent = requireAgent(p.agentId);
        await profileApi.deleteProfile(agent);
        applyProfileRoster(await profileApi.listProfiles());
        if (agentRoster.some((entry) => entry.id === agent.id)) throw new Error("Hermes profile deletion was not verified.");
        return resOk(id, { ok: true, removed: true });
      }

      case "agents.files.list":
        return resOk(id, await profileApi.listFiles(requireAgent(p.agentId)));

      case "agents.files.get": {
        const agent = requireAgent(p.agentId);
        return resOk(id, { workspace: agent.workspace, file: await profileApi.readFile(agent, p.name) });
      }

      case "agents.files.set":
        return resOk(id, await profileApi.writeFile(requireAgent(p.agentId), p.name, p.content));

      case "config.get":
        return resOk(id, {
          config: { gateway: { reload: { mode: "hot" } } },
          hash: "hermes-agent",
          exists: true,
          path: "",
        });

      case "sessions.list": {
        const selected = asString(p.agentId);
        if (selected) scopeForAgent(selected);
        const roster = selected ? agentRoster.filter((agent) => agent.id === selected) : agentRoster;
        const limit = Number.isInteger(p.limit) ? Math.min(100, Math.max(1, p.limit)) : 20;
        const search = asString(p.search).toLowerCase();
        const perAgent = await Promise.all(roster.map(async (agent) => {
          const rows = await listStoredSessions(agent.id, 100);
          const mainKey = `agent:${agent.id}:${MAIN_KEY}`;
          const main = sessions.get(mainKey) ?? findTitledMain(rows);
          const origin = { label: agent.name, provider: "hermes" };
          const toSessionRow = (row, key, fallback) => ({
            key, agentId: agent.id, origin,
            ...(row?.model ? { model: row.model } : {}),
            ...(row?.provider ? { modelProvider: row.provider } : {}),
            displayName: asString(row?.title, fallback),
            updatedAt: typeof (row?.last_active_at ?? row?.started_at) === "number"
              ? (row.last_active_at ?? row.started_at) * 1000 : null,
          });
          return [
            ...(main ? [toSessionRow(main, mainKey, "Main")] : []),
            ...rows.map((row) => toSessionRow(row, `agent:${agent.id}:${storedRowId(row)}`, "Session")),
          ];
        }));
        const result = perAgent.flat().filter((row) => !search ||
          row.key.toLowerCase().includes(search) || row.displayName.toLowerCase().includes(search));
        return resOk(id, { sessions: result.slice(0, limit) });
      }

      case "sessions.preview": {
        const keys = Array.isArray(p.keys) ? p.keys.slice(0, 64) : [];
        const limit = Number.isInteger(p.limit) ? Math.min(50, Math.max(1, p.limit)) : 8;
        const maxChars = Number.isInteger(p.maxChars) ? Math.min(4000, Math.max(1, p.maxChars)) : 240;
        const previews = await Promise.all(keys.map(async (key) => {
          try {
            const items = (await readSessionHistory(key)).slice(-limit).map((message) => ({
              role: message.role, text: typeof message.content === "string" ? message.content.slice(0, maxChars) : "", timestamp: message.timestamp,
            }));
            return { key, status: items.length ? "ok" : "empty", items };
          } catch (error) {
            return { key, status: "error", error: errorMessage(error), items: [] };
          }
        }));
        return resOk(id, { ts: Date.now(), previews });
      }

      case "sessions.patch": {
        if (!canMutateModel) {
          return resErr(id, "hermes_agent.model_switch_unsupported", "This Hermes connection lacks canonical model changes.");
        }
        const key = asString(p.key, defaultMainKey());
        if (Object.keys(p).some((field) => field !== "key" && field !== "model")) {
          return resErr(id, "hermes_agent.unsupported_session_setting", "This native session supports model changes only.");
        }
        const model = asString(p.model);
        if (!model) return resErr(id, "hermes_agent.invalid_model", "Select a specific model.");
        if (modelMutations.has(key)) return resErr(id, "hermes_agent.session_busy", "A model change is pending for this session.");
        modelMutations.add(key);
        try {
          const scope = scopeForAgent(parseSessionKey(key).agentId);
          const inventory = await client.request("model.options", scope);
          const choice = selectCatalogModel(normalizeModelCatalog(inventory), model);
          if (!choice) return resErr(id, "hermes_agent.invalid_model", "The model is unavailable for this profile.");
          const entry = await ensureSession(key);
          if (!entry.storedId) {
            return resErr(id, "hermes_agent.model_switch_unsupported", "This backend did not identify a stored session for model changes.");
          }
          const fence = await client.request("session.resume", { session_id: entry.storedId, omit_messages: true, ...scope }, SESSION_RPC_TIMEOUT_MS);
          if (!Number.isInteger(fence?.revision) || !Number.isInteger(fence?.execution_generation)) {
            return resErr(id, "hermes_agent.model_switch_unsupported", "This backend does not expose canonical model mutation fences.");
          }
          const storedId = asString(fence.stored_session_id, entry.storedId);
          const current = rememberSession(key, { stored_session_id: storedId, ...fence });
          if (isEffectiveModel(inventory, choice, current)) {
            return resOk(id, { ok: true, key, resolved: { model: choice.id, modelProvider: choice.provider } });
          }
          const receipt = await client.request("session.mutate", {
            session_id: storedId, request_id: randomUUID(), expected_revision: fence.revision,
            expected_generation: fence.execution_generation, operation: "model",
            payload: { model: choice.id, provider: choice.provider }, ...scope,
          }, SESSION_RPC_TIMEOUT_MS);
          if (receipt?.status === "confirmation_required") {
            return resErr(id, "hermes_agent.model_confirmation_required", asString(receipt.confirm_message, "Hermes requires interactive confirmation for this model."));
          }
          if ((receipt?.status && receipt.status !== "committed") || !Number.isInteger(receipt?.revision)) {
            return resErr(id, "hermes_agent.model_not_applied", "Hermes returned no committed model change.");
          }
          const snapshot = await client.request("session.resume", { session_id: storedId, omit_messages: true, ...scope }, SESSION_RPC_TIMEOUT_MS);
          const actual = rememberSession(key, { stored_session_id: storedId, ...snapshot });
          if (!isEffectiveModel(inventory, choice, actual)) {
            return resErr(id, "hermes_agent.model_not_applied", "Hermes did not confirm the requested model.");
          }
          return resOk(id, { ok: true, key, resolved: { model: choice.id, modelProvider: choice.provider } });
        } catch (error) {
          const code = error?.code === -32601 ? "hermes_agent.model_switch_unsupported" : "hermes_agent.model_switch_failed";
          return resErr(id, code, errorMessage(error));
        } finally {
          modelMutations.delete(key);
        }
      }

      case "sessions.reset": {
        const key = asString(p.key, defaultMainKey());
        const { agentId, tail } = parseSessionKey(key);
        const scope = scopeForAgent(agentId);
        if (tail !== MAIN_KEY) return resErr(id, "hermes_agent.invalid_session", "Reset is available for the profile's main chat.");
        if (runBySessionKey.has(key) || sessionLoads.has(key) || modelMutations.has(key)) {
          return resErr(id, "hermes_agent.session_busy", "Wait for the current session operation to finish.");
        }
        const previous = sessions.get(key);
        const requestId = resetAttempts.get(key)?.requestId || asString(p.idempotencyKey) || randomUUID();
        const reset = (async () => {
          if (!canonicalSessions) {
            const fresh = await createSession(scope, requestId);
            if (previous?.runtimeId === fresh?.session_id) throw new Error("Hermes returned the previous runtime for a new session.");
            return rememberSession(key, fresh);
          }
          const owned = await resumeOwnedMain(scope);
          if (!owned) return rememberSession(key, await createSession(scope, requestId));
          const storedId = asString(owned.stored_session_id, asString(owned.session_id));
          if (owned.running || !Number.isInteger(owned.revision) || !Number.isInteger(owned.execution_generation)) {
            throw new Error("Hermes did not report an idle, fenced main session.");
          }
          let attempt = resetAttempts.get(key);
          if (!attempt && owned.message_count === 0) return rememberSession(key, owned);
          if (!attempt || attempt.requestId !== requestId || attempt.sessionId !== storedId) {
            attempt = { requestId, sessionId: storedId, revision: owned.revision, generation: owned.execution_generation };
            resetAttempts.set(key, attempt);
          }
          const resetReceipt = await client.request("session.mutate", {
            ...scope, session_id: storedId, request_id: requestId,
            expected_revision: attempt.revision, expected_generation: attempt.generation,
            operation: "reset", payload: {},
          }, SESSION_RPC_TIMEOUT_MS);
          if (!asString(resetReceipt?.target_session_id) ||
            resetReceipt.target_session_id === resetReceipt.previous_target_session_id ||
            !Number.isInteger(resetReceipt.revision)) throw new Error("Hermes returned no committed reset receipt.");
          const snapshot = await client.request("session.resume", { session_id: storedId, ...scope }, SESSION_RPC_TIMEOUT_MS);
          if (!Array.isArray(snapshot?.messages) || snapshot.messages.length > 0) {
            throw new Error("Hermes did not confirm an empty transcript for the reset.");
          }
          return rememberSession(key, snapshot);
        })();
        sessionLoads.set(key, reset);
        let updated;
        try {
          updated = await reset;
          resetAttempts.delete(key);
        } catch (error) {
          if (error?.code !== undefined) resetAttempts.delete(key);
          return resErr(id, "hermes_agent.reset_failed", errorMessage(error));
        } finally {
          sessionLoads.delete(key);
        }
        if (previous?.subscriptionId && previous.subscriptionId !== updated.subscriptionId) {
          await client.request("session.detach", { session_id: previous.storedId, subscription_id: previous.subscriptionId, ...scope })
            .catch((error) => log(`[hermes-agent] previous session detach failed: ${errorMessage(error)}`));
        }
        return resOk(id, { ok: true });
      }

      case "chat.send": {
        const sessionKey = asString(p.sessionKey, defaultMainKey());
        const text = asString(p.message);
        const runId = asString(p.idempotencyKey) || randomUUID();
        if (!text) return resErr(id, "hermes_agent.empty_prompt", "A prompt is required.");
        if (Array.isArray(p.attachments) && p.attachments.length > 0) {
          return resErr(id, "hermes_agent.attachments_unsupported", "This connection cannot transfer browser attachments to Hermes.");
        }
        const previous = submissions.get(runId);
        if (previous && (previous.sessionKey !== sessionKey || previous.text !== text)) {
          return resErr(id, "hermes_agent.submission_conflict", "This submission id already identifies a different prompt.");
        }
        if (previous) {
          const answer = await previous.result;
          return answer.ok ? resOk(id, answer.payload) : resErr(id, answer.error.code, answer.error.message);
        }
        const result = (async () => {
          const entry = await ensureSession(sessionKey);
          const backendKey = eventSessionKey(entry.runtimeId) ?? sessionKey;
          const activeId = runBySessionKey.get(backendKey);
          if (activeId === runId) return resOk(id, { status: "started", runId });
          if (activeId) return resErr(id, "hermes_agent.session_busy", "This Hermes session already has an active run.");
          const canonical = Boolean(entry.subscriptionId);
          const run = { sessionKey: backendKey, entry, buffer: "", aborted: false, nativeIds: new Set(),
            awaitingReceipt: canonical, delayedEvents: [] };
          activeRuns.set(runId, run);
          runBySessionKey.set(backendKey, runId);
          const scope = scopeForAgent(parseSessionKey(sessionKey).agentId);
          let receipt;
          try {
            receipt = await client.request("prompt.submit", {
              session_id: canonical ? entry.storedId : entry.runtimeId, text,
              ...(canonical ? { ...scope, submission_id: runId } : {}),
            });
            if (canonical && receipt?.status === "unknown" && asString(receipt.admission_id)) {
              throw new Error("Hermes retained the admission but its execution state is unknown.");
            }
            if (!(canonical ? ["started", "queued", "terminal"].includes(receipt?.status) && asString(receipt?.admission_id)
              : receipt?.status === "streaming")) {
              throw new Error("Hermes did not confirm prompt admission.");
            }
            run.admissionId = receipt.admission_id;
            run.status = receipt.status;
            run.generation = receipt.execution_generation ?? run.generation;
          } catch (error) {
            retireRun(runId, run);
            const uncertain = error?.code === undefined;
            const code = uncertain ? (canonical ? "hermes_agent.prompt_uncertain" : "hermes_agent.legacy_prompt_uncertain") : "hermes_agent.prompt_failed";
            return resErr(id, code, errorMessage(error));
          } finally {
            run.awaitingReceipt = false;
            for (const event of run.delayedEvents) handleNativeEvent(...event);
            run.delayedEvents.length = 0;
          }
          if (canonical && receipt.status === "terminal" && activeRuns.get(runId) === run) {
            retireRun(runId, run);
            const settled = await client.request("prompt.receipt", {
              ...scope, session_id: entry.storedId, admission_id: receipt.admission_id, include_result: true,
            });
            if (["failed", "error", "cancelled", "interrupted"].includes(settled?.outcome)) {
              return resErr(id, "hermes_agent.prompt_failed", asString(settled?.result?.error, `Hermes reports the run as ${settled.outcome}.`));
            }
            return resOk(id, { status: "terminal", runId, text: asString(settled?.result?.final_response) });
          }
          return resOk(id, { status: "started", runId });
        })().catch((error) => resErr(id, "hermes_agent.session_failed", errorMessage(error)));
        submissions.set(runId, { sessionKey, text, result });
        void result.then((response) => {
          if (response.error?.code === "hermes_agent.prompt_uncertain" ||
            response.error?.code === "hermes_agent.session_busy") submissions.delete(runId);
        });
        // Bound memory independently of active run tracking. Hermes itself fences canonical submissions.
        if (submissions.size > 1024) submissions.delete(submissions.keys().next().value);
        return result;
      }

      case "chat.abort": {
        const sessionKey = asString(p.sessionKey, defaultMainKey());
        const runId = asString(p.runId) || runBySessionKey.get(sessionKey);
        const run = activeRuns.get(runId);
        if (!run || (p.sessionKey && run.sessionKey !== sessionKey)) return resOk(id, { ok: true, aborted: 0 });
        try {
          const { entry } = run;
          if (entry.subscriptionId && run.status === "queued" && run.admissionId) {
            const cancelled = await client.request("prompt.cancel", {
              ...scopeForAgent(parseSessionKey(run.sessionKey).agentId),
              session_id: entry.storedId, admission_id: run.admissionId,
            });
            if (cancelled?.status !== "terminal" || !["cancelled", "interrupted"].includes(cancelled?.outcome)) {
              return resErr(id, "hermes_agent.interrupt_failed", "Hermes did not confirm cancellation of this queued prompt.");
            }
            if (activeRuns.has(runId)) {
              emitChat(runId, run.sessionKey, "aborted", {});
              retireRun(runId, run);
            }
            return resOk(id, { ok: true, aborted: 1 });
          }
          if (entry.subscriptionId && !Number.isInteger(run.generation)) {
            return resErr(id, "hermes_agent.run_not_started", "Hermes has not reported an active generation for this run.");
          }
          const result = await client.request("session.interrupt", {
            session_id: entry.subscriptionId ? entry.storedId : entry.runtimeId,
            ...(entry.subscriptionId ? { ...scopeForAgent(parseSessionKey(run.sessionKey).agentId), execution_generation: run.generation } : {}),
          });
          if (result?.interrupted === false) return resErr(id, "hermes_agent.interrupt_failed", "Hermes did not interrupt this run.");
          run.aborted = true;
          run.replyUsage = null;
          clearSubagents(run.sessionKey, runId);
          return resOk(id, { ok: true, aborted: 1 });
        } catch (error) {
          return resErr(id, "hermes_agent.interrupt_failed", errorMessage(error));
        }
      }

      case "chat.history": {
        const sessionKey = asString(p.sessionKey, defaultMainKey());
        const limit = Number.isInteger(p.limit) ? Math.min(1000, Math.max(1, p.limit)) : 200;
        return resOk(id, { sessionKey, messages: (await readSessionHistory(sessionKey)).slice(-limit) });
      }

      case "agent.wait": {
        const runId = asString(p.runId);
        const timeoutMs = typeof p.timeoutMs === "number" ? p.timeoutMs : 30_000;
        const start = Date.now();
        while (activeRuns.has(runId) && Date.now() - start < timeoutMs) {
          await new Promise((r) => setTimeout(r, 100));
        }
        return resOk(id, { status: activeRuns.has(runId) ? "running" : "done" });
      }

      case "status": {
        const recent = [...sessions.keys()].map((key) => ({ key, updatedAt: Date.now() }));
        const byAgent = agentRoster.map((agent) => ({
          agentId: agent.id,
          recent: recent.filter((entry) => parseSessionKey(entry.key).agentId === agent.id),
        }));
        return resOk(id, { sessions: { recent, byAgent } });
      }

      case "wake":
        return handleMethod("chat.send", { message: p.text, idempotencyKey: p.idempotencyKey }, id);

      case "models.list": {
        const agentId = asString(p.agentId, defaultAgentId);
        const result = await client.request("model.options", scopeForAgent(agentId));
        if (![result?.providers, result?.options].some(Array.isArray) && !asString(result?.model)) {
          throw new Error("Hermes returned an invalid model catalog.");
        }
        return resOk(id, { models: normalizeModelCatalog(result) });
      }

      case "skills.status":
        return resOk(id, await profileApi.skillStatus(requireAgent(p.agentId)));

      case "skills.update":
        return resOk(id, await profileApi.updateSkill(requireAgent(p.agentId), p));

      case "cron.list":
        return resOk(id, await cron.list(p));

      case "cron.add":
      case "cron.update":
      case "cron.pause":
      case "cron.resume":
      case "cron.remove":
      case "cron.run":
        return resOk(id, await cron.mutate(method.slice("cron.".length), p));

      case "exec.approval.resolve": {
        const result = await approvals.resolve(p.id, p.decision);
        return result.ok ? resOk(id, { ok: true }) : resErr(id, result.code, result.message);
      }

      case "tasks.list":
        if (!remoteCapabilities.has(method)) return resErr(id, "METHOD_NOT_FOUND", "Native Kanban is unavailable.");
        return resOk(id, await tasks.list(p));

      case "tasks.detail":
        if (!remoteCapabilities.has(method)) return resErr(id, "METHOD_NOT_FOUND", "Native Kanban activity is unavailable.");
        return resOk(id, await tasks.detail(p.id));

      case "tasks.runMonitor": {
        if (!remoteCapabilities.has(method)) return resErr(id, "METHOD_NOT_FOUND", "Native Kanban monitoring is unavailable.");
        if (readingKanbanMonitor) return resErr(id, "hermes_agent.monitor_busy", "A Kanban monitor read is already in progress.");
        const agent = requireAgent(p.agentId);
        readingKanbanMonitor = true;
        try {
          return resOk(id, await tasks.monitor({
            agentId: agent.id, profile: agent.profile, selection: p.selection,
            http: profileRequest, signal: kanbanMonitorLifetime.signal,
          }));
        } finally {
          readingKanbanMonitor = false;
        }
      }

      case "tasks.create":
        if (!remoteCapabilities.has(method)) return resErr(id, "METHOD_NOT_FOUND", "Native Kanban creation is unavailable.");
        return resOk(id, await tasks.create(p));

      case "tasks.update":
        return resOk(id, await tasks.update(p));

      case "tasks.delete":
        return resOk(id, await tasks.remove(p.id));

      default:
        return resErr(id, "METHOD_NOT_FOUND", `Native Hermes does not support ${method}.`);
    }
  };

  // --- virtual WebSocket surface -------------------------------------------

  upstream.send = (raw) => {
    let frame;
    try {
      frame = JSON.parse(String(raw ?? ""));
    } catch {
      return;
    }
    if (!frame || frame.type !== "req") return;

    const { id, method, params } = frame;
    const respond = (result) => emitFrame(result);

    if (method === "connect") {
      handleConnect(id).then(respond, (err) =>
        respond(resErr(id, "hermes_agent.connect_failed", errorMessage(err)))
      );
      return;
    }

    handleMethod(method, params, id).then(respond, (err) => {
      const code = err instanceof UncertainHermesWrite ? "hermes_agent.write_uncertain" :
        err instanceof HermesHttpError && [404, 405, 501].includes(err.status) ? "hermes_agent.resource_unavailable" :
          "hermes_agent.request_failed";
      if (code === "hermes_agent.request_failed") logError(`[hermes-agent] method "${method}" failed.`);
      respond(resErr(id, code, errorMessage(err)));
    });
  };

  const stopOfficeSpeech = () => {
    stopKanbanActivity?.();
    stopKanbanActivity = null;
    officeSpeech?.close();
    officeSpeech = null;
  };

  upstream.close = (code, reason) => {
    closed = true;
    upstream.readyState = CLOSED;
    kanbanMonitorLifetime.abort();
    stopOfficeSpeech();
    approvals.clear();
    client.close(code, reason);
  };

  upstream.terminate = () => {
    closed = true;
    upstream.readyState = CLOSED;
    kanbanMonitorLifetime.abort();
    stopOfficeSpeech();
    approvals.clear();
    client.terminate();
  };

  client.on("ready", async (payload) => {
    canonicalSessions = payload?.session_authority === true;
    if (canonicalSessions) {
      const description = await client.request("runtime.describe", {}, 3_000).catch(() => null);
      canMutateModel = description?.capabilities?.includes("session-transcript-v1") ?? false;
    }
    if (closed) return;
    upstream.readyState = OPEN;
    log(`[hermes-agent] JSON-RPC gateway ready at ${redactUrl(client.url)}`);
    upstream.emit("open");
  });

  client.on("close", (code, reason) => {
    closed = true;
    upstream.readyState = CLOSED;
    kanbanMonitorLifetime.abort();
    stopOfficeSpeech();
    upstream.emit("close", code, Buffer.from(String(reason ?? "")));
  });

  client.on("error", (err) => {
    upstream.emit("error", err);
  });

  client.connect();

  return upstream;
}

module.exports = {
  createHermesAgentUpstream,
  toHermes3dMessages,
  toHermes3dCronJobs,
  toHermes3dSchedule,
  toHermes3dAgents,
  resolveDefaultAgentId,
  MAIN_SESSION_KEY,
  AGENT_ID,
};
