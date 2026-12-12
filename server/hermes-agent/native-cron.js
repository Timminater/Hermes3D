const ROOT = "/api/cron/jobs";
const JOB_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const text = (value) => typeof value === "string" ? value.trim() : "";
const idOf = (job) => job?.id || job?.job_id;

const requireJobId = (id) => {
  if (typeof id !== "string" || !JOB_ID.test(id)) throw new Error("A canonical Hermes cron job ID is required.");
  return id;
};

const checkedJob = (job, agent, expectedId) => {
  const id = idOf(job);
  const owner = job?.profile_name || job?.profile;
  if (typeof id !== "string" || id === "unknown" || !JOB_ID.test(id) ||
      (expectedId && id !== expectedId) || (owner && owner !== agent.id)) {
    throw new Error("Hermes returned an invalid cron job or a mismatched owner.");
  }
  return job;
};

const deliveryTarget = (delivery) => {
  if (!delivery || delivery.mode === "none") return "local";
  const channel = text(delivery.channel);
  const to = text(delivery.to);
  if (delivery.mode !== "announce" || !/^[a-z0-9_-]+$/i.test(channel) || to.includes(",")) {
    throw new Error("Unsupported Hermes cron delivery target.");
  }
  if (channel === "last") throw new Error("Choose a named delivery channel for Hermes cron.");
  return to ? `${channel}:${to}` : channel;
};

const cronFields = (params, { update = false } = {}) => {
  const fields = {};
  if (!update || params.name !== undefined) {
    fields.name = text(params.name);
    if (!fields.name) throw new Error("Cron job name is required.");
  }
  if (!update || params.payload !== undefined) {
    fields.prompt = params.payload?.kind === "agentTurn" ? text(params.payload.message) : "";
    if (!fields.prompt) throw new Error("Hermes cron requires an isolated agent-turn prompt.");
  }
  if (params.sessionTarget === "main" || params.sessionKey) {
    throw new Error("Hermes cron cannot target an existing office chat session.");
  }
  const schedule = params.schedule;
  if (!update || schedule !== undefined) {
    if (schedule?.kind === "at" && Number.isFinite(Date.parse(schedule.at))) {
      fields.schedule = new Date(schedule.at).toISOString();
      fields.repeat = 1;
    } else if (schedule?.kind === "every" && Number.isSafeInteger(schedule.everyMs) &&
      schedule.everyMs > 0 && schedule.everyMs % 60_000 === 0 && schedule.anchorMs == null) {
      fields.schedule = `every ${schedule.everyMs / 60_000}m`;
    } else if (schedule?.kind === "cron" && text(schedule.expr).split(/\s+/).length === 5) {
      fields.schedule = schedule.expr.trim();
      if (text(schedule.tz)) fields.timezone = schedule.tz.trim();
    } else {
      throw new Error("Hermes cron requires an absolute time, a whole-minute interval, or a cron expression.");
    }
  }
  if (params.deleteAfterRun === true) fields.repeat = 1;
  if (params.enabled !== undefined) {
    if (typeof params.enabled !== "boolean") throw new Error("Cron enabled must be a boolean.");
    if (update) fields.enabled = params.enabled;
    else fields.paused = !params.enabled;
  }
  if (params.delivery !== undefined || !update) fields.deliver = deliveryTarget(params.delivery);
  if (text(params.payload?.model)) fields.model = params.payload.model.trim();
  if (!Object.keys(fields).length) throw new Error("No supported cron changes supplied.");
  return fields;
};

const createNativeCron = ({ api, roster, requireAgent, receipts, mapJobs }) => {
  const listForAgent = async (agent, options = undefined) => {
    const result = await api.request(ROOT, agent, options);
    const rows = Array.isArray(result) ? result : result?.jobs;
    if (!Array.isArray(rows) || result?.ok === false || result?.success === false) {
      throw new Error("Hermes returned an invalid cron list.");
    }
    const seen = new Set();
    for (const row of rows) {
      checkedJob(row, agent);
      if (seen.has(idOf(row))) throw new Error("Hermes returned duplicate cron job IDs.");
      seen.add(idOf(row));
    }
    return rows;
  };
  const scan = async () => {
    const results = [];
    const agents = roster();
    for (let offset = 0; offset < agents.length; offset += 8) {
      const batch = await Promise.all(agents.slice(offset, offset + 8).map(async (agent) =>
        ({ agent, jobs: await listForAgent(agent) })));
      results.push(...batch);
    }
    return results;
  };
  const locate = async (id, requested) => {
    requireJobId(id);
    const matches = (await scan()).flatMap(({ agent, jobs }) =>
      jobs.filter((job) => idOf(job) === id).map((job) => ({ agent, job })));
    if (matches.length !== 1 || (requested && matches[0].agent.id !== requested.id)) {
      throw new Error("Hermes cron job ownership could not be verified.");
    }
    return matches[0];
  };
  const summary = (job, agent) => mapJobs([job], agent.id)[0];
  return {
    listForAgent,
    async list({ agentId, includeDisabled }) {
      const results = agentId ? [{ agent: requireAgent(agentId), jobs: await listForAgent(requireAgent(agentId)) }] : await scan();
      const seen = new Set();
      return { jobs: results.flatMap(({ agent, jobs }) => {
        for (const job of jobs) {
          if (seen.has(idOf(job))) throw new Error("Cron job IDs are ambiguous across Hermes profiles.");
          seen.add(idOf(job));
        }
        return mapJobs(jobs.filter((job) => includeDisabled !== false || job.enabled !== false), agent.id);
      }) };
    },
    async mutate(action, params) {
      if (action === "add") {
        const agent = requireAgent(params.agentId);
        const body = cronFields(params);
        return receipts(agent, action, params.idempotencyKey, body, async (submit) => {
          const job = checkedJob(await submit(() => api.request(ROOT, agent, { method: "POST", body })), agent);
          const saved = (await listForAgent(agent)).find((candidate) => idOf(candidate) === idOf(job));
          if (!saved) throw new Error("Hermes did not confirm the stored cron job.");
          return summary(saved, agent);
        }, async (id) => summary((await locate(id, agent)).job, agent));
      }
      const requested = params.agentId ? requireAgent(params.agentId) : null;
      const id = requireJobId(params.id);
      const path = `${ROOT}/${encodeURIComponent(id)}`;
      if (action === "run") {
        const receiptOwner = requested ?? await receipts.findRunOwner(roster(), params.idempotencyKey);
        const discovered = receiptOwner ? undefined : await locate(id, null);
        const agent = receiptOwner ?? discovered.agent;
        return receipts(agent, action, params.idempotencyKey, { id }, async (submit) => {
          // A completed one-shot job can disappear from the list. Validate
          // ownership before a fresh submission and replay a receipt directly.
          const { job } = discovered ?? await locate(id, agent);
          const response = await submit(() => api.request(`${path}/trigger`, agent, { method: "POST", timeoutMs: 120_000 }));
          const result = checkedJob(response, agent, id);
          const saved = (await listForAgent(agent)).find((item) => idOf(item) === id);
          if (saved && saved.last_run_at === job.last_run_at && result.state !== "completed") {
            throw new Error("Hermes did not confirm a new cron run.");
          }
          if (!saved && result.state !== "completed") throw new Error("Hermes cron run could not be verified.");
          return { id, ok: true, ran: true };
        }, (receiptId) => ({ id: receiptId, ok: true, ran: true }));
      }
      const { agent } = await locate(id, requested);
      if (action === "remove") {
        const result = await api.request(path, agent, { method: "DELETE" });
        if (result?.ok !== true || (await listForAgent(agent)).some((row) => idOf(row) === id)) {
          throw new Error("Hermes did not confirm the cron job deletion.");
        }
        return { ok: true, removed: true };
      }
      const update = action === "update";
      const updates = update ? cronFields(params.patch ?? params, { update: true }) : undefined;
      checkedJob(await api.request(update ? path : `${path}/${action}`, agent, {
        method: update ? "PUT" : "POST", ...(updates ? { body: { updates } } : {}),
      }), agent, id);
      return summary((await locate(id, agent)).job, agent);
    },
  };
};

module.exports = { createNativeCron };
