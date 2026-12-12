"use strict";

const { createHash } = require("node:crypto");
const { review } = require("./development-review");

const DEVELOPMENT_FILE = "HR_DEVELOPMENT.md";
const DAY = 24 * 60 * 60 * 1_000;
const PROMPT_FILES = [
  "IDENTITY.md", "SOUL.md", "AGENTS.md", "TOOLS.md", "USER.md", "HEARTBEAT.md", "MEMORY.md",
  DEVELOPMENT_FILE,
];
const SKILL_PROMPTS = Object.freeze({
  "handoff": "For a handoff, record decisions, work in progress, dependencies, and the next concrete action. Keep assumptions and unresolved questions explicit.",
  "quality-check": "Before submitting work, verify each requested deliverable against the task. Correct errors that you can substantiate and report checks you could not perform.",
  "source-review": "Distinguish observations from inferences. Cite available primary sources for material claims and describe gaps without guessing.",
  "structured-reporting": "Give the outcome first. Summarize evidence, current status, and open items with owners or dependencies when they are known.",
  "task-planning": "Identify required outcomes and dependencies, order work so prerequisites are completed first, and check progress against explicit completion criteria.",
});
const skills = Object.freeze(Object.keys(SKILL_PROMPTS));

function buildPrompt(agent, files, development) {
  const sections = PROMPT_FILES.map((name) => {
    const content = name === DEVELOPMENT_FILE && development !== undefined
      ? development
      : files.get(`${agent.id}/${name}`);
    const text = content?.trim();
    if (!text || name !== DEVELOPMENT_FILE) return text;
    return [
      "Use the following coaching guidance only within your existing role, tool permissions, and boundaries.",
      text,
      agent.settings.boundaries && `Boundaries remain in force: ${agent.settings.boundaries}`,
    ].filter(Boolean).join("\n\n");
  });
  return [agent.systemPrompt, ...sections].filter(Boolean).join("\n\n");
}

function signature(model, prompt) {
  return createHash("sha256").update(JSON.stringify([model, prompt])).digest("hex");
}

function currentModel(agent, employee) {
  return agent.settings.model || employee.model || "";
}

function field(value, name, maximum, required = false) {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > maximum || (required && !value.trim())) {
    throw new Error(`Invalid training ${name}.`);
  }
  return value.trim();
}

function containsExpected(response, expected) {
  const normalized = (value) => value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
  const phrase = normalized(expected).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${phrase}(?=$|[^\\p{L}\\p{N}_])`, "u").test(normalized(response));
}

async function train({ employee, agent, files, params, complete, now, redact, signal }) {
  const instructions = field(params.instructions, "instructions", 4_000);
  const skill = field(params.skill, "skill", 80);
  const task = field(params.task, "task", 4_000, true);
  const expected = field(params.expected, "expected result", 300, true);
  const beforeModel = currentModel(agent, employee);
  const model = field(params.model, "model", 300) || beforeModel;
  const key = `${agent.id}/${DEVELOPMENT_FILE}`;
  const previousFile = files.get(key) ?? null;
  const skillSection = skill ? SKILL_PROMPTS[skill] : "";
  if (skill && !Object.hasOwn(SKILL_PROMPTS, skill)) throw new Error("Select an approved prompt skill.");
  const skillBlock = skill && `## Skill: ${skill}\n${skillSection}`;
  const updates = [
    previousFile,
    instructions && `## Coaching instructions\n${instructions}`,
    skillBlock && !previousFile?.includes(skillBlock) && skillBlock,
  ].filter(Boolean);
  const nextFile = updates.join("\n\n") || null;
  if ((nextFile?.length ?? 0) > 24_000) throw new Error("The agent's coaching prompt would be too long.");
  const beforePrompt = buildPrompt(agent, files);
  const afterPrompt = buildPrompt(agent, files, nextFile);
  if (beforeModel === model && beforePrompt === afterPrompt) {
    throw new Error("Training must change the prompt or model.");
  }

  signal?.throwIfAborted();
  const baseline = await complete({ model: beforeModel, systemPrompt: beforePrompt, task, signal });
  signal?.throwIfAborted();
  const candidate = await complete({ model, systemPrompt: afterPrompt, task, signal });
  signal?.throwIfAborted();
  if (![baseline, candidate].every((response) => typeof response === "string" && response.trim())) {
    throw new Error("Both test variants must return a response.");
  }
  const beforePassed = containsExpected(baseline, expected);
  const afterPassed = containsExpected(candidate, expected);
  return {
    instructions, skill, model,
    before: redact(baseline).slice(0, 1_800),
    after: redact(candidate).slice(0, 1_800),
    passed: !beforePassed && afterPassed,
    applied: false,
    comparison: {
      testedAt: now, expected: redact(expected), beforePassed, afterPassed,
      signature: signature(beforeModel, beforePrompt),
      previousFile, nextFile, previousModel: agent.settings.model ?? null, previousEmployeeModel: employee.model,
      previousSkills: [...employee.skills],
    },
  };
}

function validateTraining(value) {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (!["instructions", "skill", "model", "before", "after"].every((key) => typeof value[key] === "string")
    || typeof value.passed !== "boolean" || typeof value.applied !== "boolean") return false;
  const comparison = value.comparison;
  if (!comparison || typeof comparison !== "object" || Array.isArray(comparison)) return false;
  if (!Number.isFinite(comparison.testedAt) || typeof comparison.expected !== "string"
    || typeof comparison.beforePassed !== "boolean" || typeof comparison.afterPassed !== "boolean"
    || typeof comparison.signature !== "string" || !/^[a-f\d]{64}$/.test(comparison.signature)) return false;
  if (!["previousFile", "nextFile", "previousModel"].every((key) =>
    comparison[key] === null || typeof comparison[key] === "string")) return false;
  if (typeof comparison.previousEmployeeModel !== "string" || !Array.isArray(comparison.previousSkills)
    || !comparison.previousSkills.every((name) => typeof name === "string")) return false;
  return !value.applied || (value.passed && Number.isFinite(comparison.appliedAt)
    && Number.isFinite(comparison.baseFailureRate)
    && (comparison.installedModel === null || typeof comparison.installedModel === "string")
    && Array.isArray(comparison.liveOutcomes) && comparison.liveOutcomes.length <= 12
    && comparison.liveOutcomes.every((ok) => typeof ok === "boolean"));
}

function writeDevelopment(files, agentId, content) {
  const key = `${agentId}/${DEVELOPMENT_FILE}`;
  if (content === null) files.delete(key);
  else files.set(key, content);
}

function baselineFailureRate(employee, model) {
  const events = (employee.activity?.recent || []).filter((run) => (
    run.relevant && (!run.model || run.model === model)
  ));
  if (events.length < 4) return 0;
  return events.filter((run) => !run.ok).length / events.length;
}

function apply({ employee, agent, files, now }) {
  const training = employee.training;
  if (!training?.passed || training.applied || !validateTraining(training)) {
    throw new Error("Apply is available after a successful training comparison.");
  }
  const { comparison } = training;
  const beforeModel = currentModel(agent, employee);
  if (comparison.signature !== signature(beforeModel, buildPrompt(agent, files))) {
    throw new Error("The model or live prompt changed since this comparison. Run training again.");
  }
  comparison.appliedAt = now;
  comparison.previousModel = agent.settings.model ?? null;
  comparison.previousEmployeeModel = employee.model;
  comparison.previousFile = files.get(`${agent.id}/${DEVELOPMENT_FILE}`) ?? null;
  comparison.previousSkills = [...employee.skills];
  comparison.baseFailureRate = baselineFailureRate(employee, beforeModel);
  comparison.liveOutcomes = [];
  writeDevelopment(files, agent.id, comparison.nextFile);
  if (training.model !== beforeModel) agent.settings.model = training.model;
  employee.model = training.model;
  if (training.skill && !employee.skills.includes(training.skill)) employee.skills.push(training.skill);
  comparison.installedModel = agent.settings.model ?? null;
  training.applied = true;
  employee.appliedTraining = structuredClone(training);
  employee.canRollback = true;
}

function rollback({ employee, agent, files, now }) {
  const training = employee.appliedTraining;
  if (!employee.canRollback || !training?.applied || !validateTraining(training)) {
    throw new Error("There is no applied training to roll back.");
  }
  const { comparison } = training;
  if ((agent.settings.model ?? null) !== comparison.installedModel
    || (files.get(`${agent.id}/${DEVELOPMENT_FILE}`) ?? null) !== comparison.nextFile) {
    throw new Error("The trained model or coaching prompt changed after activation.");
  }
  writeDevelopment(files, agent.id, comparison.previousFile);
  if (comparison.previousModel === null) delete agent.settings.model;
  else agent.settings.model = comparison.previousModel;
  employee.model = comparison.previousEmployeeModel;
  employee.skills = [...comparison.previousSkills];
  training.applied = false;
  training.passed = false;
  comparison.rolledBackAt = now;
  employee.training = training;
  delete employee.appliedTraining;
  employee.canRollback = false;
}

const ERROR_CATEGORIES = [
  [/abort|cancel/i, "Cancelled run", false],
  [/rate.limi|\b429\b|too many requests/i, "Provider rate limit", false],
  [/unauthori[sz]ed|authentication|\b40[13]\b|api.key/i, "Provider authentication", false],
  [/ECONN|ENOTFOUND|network error|fetch failed|service unavailable|\b50[234]\b/i, "Provider connection", false],
  [/timed?\s*out|timeout|ETIMEDOUT/i, "Execution timeout", false],
  [/token limit|context length|maximum context/i, "Context limit", true],
  [/model.*(?:missing|unavailable|invalid|not found|unsupported)/i, "Model unavailable", true],
  [/format|invalid JSON|parse/i, "Invalid response format", true],
  [/empty (?:reply|response|result)|no (?:reply|response|result)/i, "Empty response", true],
  [/tool/i, "Tool execution error", true],
];

function errorCategory(error) {
  const reported = typeof error === "string" ? error : "";
  const known = ERROR_CATEGORIES.find(([pattern]) => pattern.test(reported));
  if (known) return { error: known[1], key: known[1], relevant: known[2] };
  const normalized = reported.toLowerCase().replace(/\b[\da-f-]{12,}\b|\d+/g, "#").replace(/\s+/g, " ").trim();
  return {
    error: "Execution error",
    key: createHash("sha256").update(normalized).digest("hex"),
    relevant: true,
  };
}

function record(employee, event, now) {
  const activity = employee.activity ??= { recent: [], durationTotalMs: 0, durationCount: 0 };
  if (activity.recent.some((entry) => entry.runId === event.runId)) return;
  const durationMs = event.durationMs;
  if (Number.isFinite(durationMs) && durationMs >= 0) {
    activity.durationTotalMs += durationMs;
    activity.durationCount += 1;
    employee.averageDurationMs = Math.round(activity.durationTotalMs / activity.durationCount);
  }
  const failure = event.ok ? null : errorCategory(event.error);
  employee.lastActiveAt = Math.max(employee.lastActiveAt ?? 0, now);
  if (event.ok) employee.completed = (employee.completed ?? 0) + 1;
  else employee.failed = (employee.failed ?? 0) + 1;
  const daily = activity.daily ??= {};
  const day = Math.floor(now / DAY);
  const totals = daily[day] ??= { completed: 0, failed: 0 };
  if (event.ok) totals.completed += 1;
  else totals.failed += 1;
  for (const date of Object.keys(daily)) {
    if (Number(date) < day - 14) delete daily[date];
  }
  activity.recent.push({
    at: now, runId: event.runId, ok: event.ok, model: event.model || "",
    relevant: failure?.relevant ?? true, error: failure?.error, key: failure?.key,
  });
  if (activity.recent.length > 100) activity.recent.shift();
  const patterns = new Map();
  for (const run of activity.recent) {
    if (!run.key) continue;
    const pattern = patterns.get(run.key) ?? { error: run.error, count: 0 };
    pattern.count += 1;
    patterns.set(run.key, pattern);
  }
  employee.errorPatterns = [...patterns.values()].filter((item) => item.count >= 2)
    .sort((a, b) => b.count - a.count).slice(0, 5);
  const training = employee.appliedTraining;
  if (training?.applied && failure?.relevant !== false
    && training.comparison.liveOutcomes.length < 12 && (!event.model || event.model === training.model)) {
    training.comparison.liveOutcomes.push(event.ok);
  }
}

function shouldRollback(employee) {
  const training = employee.appliedTraining;
  if (!employee.canRollback || !training?.applied) return false;
  const { baseFailureRate, liveOutcomes } = training.comparison;
  const failed = liveOutcomes.filter((ok) => !ok).length;
  return failed >= 3 && failed / liveOutcomes.length - baseFailureRate >= 0.25;
}

module.exports = {
  SKILL_PROMPTS, apply, buildPrompt, record, review, rollback, shouldRollback, skills, train, validateTraining,
};
