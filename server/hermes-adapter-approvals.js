"use strict";

const { randomUUID } = require("crypto");

const APPROVAL_TIMEOUT_MS = 300_000;
const choices = new Map([["allow-once", "once"], ["allow-always", "always"], ["deny", "deny"]]);

function createApprovalManager({ respond, broadcast, redact }) {
  const pending = new Map();

  function expire(entry, reason) {
    clearTimeout(entry.timer);
    pending.delete(entry.payload.id);
    broadcast("exec.approval.resolved", {
      id: entry.payload.id, decision: "cancelled", resolvedBy: reason, ts: Date.now(),
    });
  }

  return {
    request(run, event) {
      const { run_id: upstreamRunId, request_id: requestId } = event;
      if (run.signal.aborted || typeof upstreamRunId !== "string" || !/^[\w-][\w.:-]{0,255}$/.test(upstreamRunId)
        || typeof requestId !== "string" || !requestId || requestId.length > 256) return;
      const exactRequest = JSON.stringify([upstreamRunId, requestId]);
      if (run.approvalRequests.has(exactRequest)) return;
      run.approvalRequests.add(exactRequest);
      const allowedChoices = Array.isArray(event.choices) ? event.choices : ["once", "deny"];
      const decisions = [...choices].filter(([, choice]) => allowedChoices.includes(choice)).map(([decision]) => decision);
      if (!decisions.length) return;
      const createdAtMs = Date.now();
      const timeout = typeof event.timeout_s === "number" && event.timeout_s > 0
        ? Math.min(event.timeout_s * 1000, 3_600_000) : APPROVAL_TIMEOUT_MS;
      const description = typeof event.command === "string" && event.command.trim()
        || typeof event.description === "string" && event.description.trim() || "Approval requested";
      const payload = {
        id: randomUUID(), decisions, managedByBackend: true,
        request: {
          command: redact(description),
          cwd: null, host: "gateway", security: "allowlist", ask: "always",
          agentId: run.agentId, sessionKey: run.sessionKey, resolvedPath: null,
        },
        createdAtMs, expiresAtMs: createdAtMs + timeout,
      };
      const entry = {
        run, upstreamRunId, requestId, payload, decisions,
        executionGeneration: event.execution_generation,
      };
      entry.timer = setTimeout(() => expire(entry, "timeout"), timeout);
      entry.timer.unref();
      pending.set(payload.id, entry);
      broadcast("exec.approval.requested", payload);
    },

    async resolve(id, decision) {
      const choice = choices.get(decision);
      if (!choice) return { code: "INVALID_DECISION", message: "Choose allow-once, allow-always, or deny." };
      const entry = pending.get(id);
      if (!entry) return { code: "NOT_FOUND", message: "That approval is no longer pending." };
      if (!entry.decisions.includes(decision)) {
        return { code: "UNSUPPORTED_DECISION", message: "The backend does not support this decision for this request." };
      }
      if (entry.resolving) return { code: "APPROVAL_BUSY", message: "An approval response is already in flight." };
      entry.resolving = true;
      try {
        await respond(entry, choice);
        if (pending.get(id) !== entry) return { code: "NOT_FOUND", message: "That approval is no longer pending." };
        clearTimeout(entry.timer);
        pending.delete(id);
        broadcast("exec.approval.resolved", { id, decision, resolvedBy: "user", ts: Date.now() });
        return null;
      } catch (error) {
        if (entry.run.closed && pending.get(id) === entry) expire(entry, "run-ended");
        return { code: "APPROVAL_FAILED", message: redact(error.message) };
      } finally {
        entry.resolving = false;
      }
    },

    replay(sendEvent) {
      for (const { payload } of pending.values()) {
        sendEvent({ type: "event", event: "exec.approval.requested", payload });
      }
    },

    closeRun(run) {
      for (const entry of pending.values()) {
        if (entry.run === run && !entry.resolving) expire(entry, "run-ended");
      }
    },

    abortRun(run) {
      for (const entry of pending.values()) {
        if (entry.run === run) expire(entry, "run-cancelled");
      }
    },
  };
}

module.exports = { createApprovalManager };
