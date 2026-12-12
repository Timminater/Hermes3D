const string = (value) => typeof value === "string" ? value.trim() : "";
const choicesByDecision = new Map([
  ["allow-once", "once"], ["allow-always", "always"], ["deny", "deny"],
]);
const failure = (code, message) => ({ ok: false, code: `hermes_agent.${code}`, message });

/** Keeps connection-local routing for prompts whose authority is Hermes. */
function createApprovalRouter({ client, emitEvent }) {
  const pending = new Map();
  const settled = new Map();
  const idFor = (sessionKey, requestId) => JSON.stringify([sessionKey, requestId]);

  function finish(id, decision, resolvedBy) {
    const request = pending.get(id);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(id);
    settled.set(id, decision);
    if (settled.size > 1024) settled.delete(settled.keys().next().value);
    emitEvent("exec.approval.resolved", { id, decision, resolvedBy, ts: Date.now() });
  }

  function withdraw(id) {
    const request = pending.get(id);
    if (!request) return;
    request.withdrawn = true;
    clearTimeout(request.timer);
    // Hermes can emit a settlement before it acknowledges our answer. Preserve
    // the in-flight answer until its receipt says who actually resolved it.
    if (!request.inFlight) finish(id, "cancelled", "hermes-agent");
  }

  function open(sessionKey, agentId, sessionId, payload, scope, serverRequestId) {
    const promptId = string(payload?.prompt_id);
    const requestId = promptId || string(payload?.request_id);
    if (!sessionId || !requestId) return;
    const id = idFor(sessionKey, requestId);
    if (pending.has(id) || settled.has(id)) return;
    const choices = Array.isArray(payload.choices) ? payload.choices : ["once", "deny"];
    const decisions = [...choicesByDecision].filter(([, choice]) => choices.includes(choice)).map(([decision]) => decision);
    if (!decisions.length) return;
    const createdAtMs = Date.now();
    const timeoutMs = typeof payload.timeout_s === "number" && payload.timeout_s > 0
      ? Math.min(payload.timeout_s * 1000, 3_600_000) : 120_000;
    const expiresAtMs = createdAtMs + timeoutMs;
    const timer = setTimeout(() => withdraw(id), timeoutMs);
    timer.unref?.();
    pending.set(id, {
      requestId, sessionId, sessionKey, promptId, scope, executionGeneration: payload.execution_generation,
      decisions, expiresAtMs, timer, serverRequestId, inFlight: null,
    });
    emitEvent("exec.approval.requested", {
      id, decisions, managedByBackend: true, createdAtMs, expiresAtMs,
      request: {
        command: string(payload.command) || string(payload.description) || string(payload.pattern_key) || "Approval requested",
        cwd: string(payload.cwd), host: string(payload.host), agentId, sessionKey,
      },
    });
  }

  function cancel(sessionKey, payload) {
    const requestId = string(payload?.prompt_id) || string(payload?.request_id);
    const id = requestId && idFor(sessionKey, requestId);
    if (id && pending.has(id)) {
      withdraw(id);
      return;
    }
    if (payload?.id === undefined) return;
    for (const [pendingId, request] of pending) {
      if (request.sessionKey === sessionKey && request.serverRequestId === payload.id) {
        withdraw(pendingId);
      }
    }
  }

  async function resolve(id, decision) {
    const choice = choicesByDecision.get(decision);
    if (!choice) return failure("invalid_approval_decision", "Unknown approval decision.");
    if (settled.get(id) === decision) return { ok: true };
    const request = pending.get(id);
    if (!request) return failure("approval_not_pending", "This approval request is no longer pending.");
    if (!request.decisions.includes(decision)) {
      return failure("unsupported_approval_decision", "This approval does not offer that choice.");
    }
    if (request.inFlight) {
      return request.inFlight.decision === decision ? request.inFlight.result
        : failure("approval_in_progress", "An answer is already being sent for this approval.");
    }
    if (request.withdrawn || Date.now() >= request.expiresAtMs) {
      withdraw(id);
      return failure("approval_not_pending", "This approval request is no longer pending.");
    }
    const result = (async () => {
      try {
        // The RPC has an application acknowledgement. Sending a JSON-RPC response
        // to an older server-initiated prompt only acknowledges a socket write.
        const params = request.promptId
          ? { prompt_id: request.promptId, execution_generation: request.executionGeneration }
          : { request_id: request.requestId };
        const response = await client.request("approval.respond", { session_id: request.sessionId, choice, ...request.scope, ...params }, 10_000);
        if ((response?.status === "resolved" && response.prompt_id === request.requestId) ||
          (!request.promptId && Number.isInteger(response?.resolved) && response.resolved > 0)) {
          finish(id, decision, "studio");
          return { ok: true };
        }
        if (response?.status === "already_resolved" || response?.resolved === 0) {
          finish(id, "cancelled", "hermes-agent");
          return failure("approval_not_pending", "Hermes reports this approval was already settled.");
        }
        return failure("approval_not_confirmed", "Hermes did not confirm the approval answer.");
      } catch (error) {
        return failure("approval_failed", error.message);
      } finally {
        request.inFlight = null;
        if (request.withdrawn) withdraw(id);
      }
    })();
    request.inFlight = { decision, result };
    return result;
  }

  function clear() {
    for (const request of pending.values()) clearTimeout(request.timer);
    pending.clear();
    settled.clear();
  }

  client.on("close", clear);
  return { open, cancel, resolve, clear };
}

module.exports = { createApprovalRouter };
