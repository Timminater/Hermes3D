import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const { apply, buildPrompt, record, review, rollback, shouldRollback, skills, train, validateTraining } =
  createRequire(import.meta.url)("../../server/hr/development");

const DAY = 24 * 60 * 60 * 1_000;
const NOW = Date.UTC(2026, 11, 12, 12);

function employee(overrides = {}) {
  return {
    agentId: "analyst", name: "Analyst", role: "Researcher", department: "Operations", project: "Inventory",
    model: "local:baseline", skills: ["research"], status: "active", protected: false, cost: 8,
    joinedAt: NOW - 10 * DAY, lastActiveAt: null, probationUntil: null, completed: 0, failed: 0,
    ...overrides,
  };
}

function trainingFixture() {
  const person = employee();
  const agent = {
    id: person.agentId,
    systemPrompt: "Summarize research evidence.",
    settings: { model: person.model, boundaries: "Keep source files read-only." },
  };
  const files = new Map([["analyst/SOUL.md", "Use concise sentences."]]);
  const params = {
    instructions: "Identify the main finding first.",
    model: "local/candidate",
    skill: "source-review",
    task: "Summarize this fixture.",
    expected: "primary source",
  };
  const complete = vi.fn()
    .mockResolvedValueOnce("An unverified claim.")
    .mockResolvedValueOnce("The primary source is the fixture. Secret-value");
  return {
    employee: person, agent, files, params, complete, now: NOW,
    redact: (text: string) => text.replace("Secret-value", "[redacted]"),
  };
}

describe("HR coaching", () => {
  it("uses the same isolated task and live prompt assembly for both variants and applies the approved skill", async () => {
    const fixture = trainingFixture();
    const beforePrompt = buildPrompt(fixture.agent, fixture.files);
    const training = await train(fixture);
    expect(skills).toContain("source-review");
    expect(fixture.complete).toHaveBeenNthCalledWith(1, {
      model: "local:baseline", systemPrompt: beforePrompt, task: fixture.params.task, signal: undefined,
    });
    expect(fixture.complete).toHaveBeenNthCalledWith(2, {
      model: "local/candidate", systemPrompt: expect.stringContaining("Keep source files read-only."), task: fixture.params.task,
      signal: undefined,
    });
    expect(training).toMatchObject({ passed: true, applied: false, after: expect.stringContaining("[redacted]") });
    expect(fixture.files.size).toBe(1);
    expect(fixture.agent.settings.model).toBe("local:baseline");
    expect(fixture.employee.skills).toEqual(["research"]);

    Object.assign(fixture.employee, { training });
    apply(fixture);
    expect(fixture.agent.settings.model).toBe("local/candidate");
    expect(fixture.employee.skills).toEqual(["research", "source-review"]);
    expect(buildPrompt(fixture.agent, fixture.files)).toBe(fixture.complete.mock.calls[1][0].systemPrompt);
    expect(buildPrompt(fixture.agent, fixture.files)).toContain("Cite available primary sources");
    expect(validateTraining(JSON.parse(JSON.stringify(training)))).toBe(true);

    fixture.files.set("analyst/SOUL.md", "Preserve an unrelated later edit.");
    rollback(fixture);
    expect(fixture.agent.settings.model).toBe("local:baseline");
    expect(fixture.files.size).toBe(1);
    expect(fixture.files.get("analyst/SOUL.md")).toBe("Preserve an unrelated later edit.");
    expect(fixture.employee.skills).toEqual(["research"]);
    expect(() => apply(fixture)).toThrow(/successful training/);
  });

  it("rejects ties, incomplete words, stale live prompts, and an unapproved skill", async () => {
    const fixture = trainingFixture();
    fixture.complete.mockReset()
      .mockResolvedValueOnce("The Primary SOURCE.")
      .mockResolvedValueOnce("The primary source is the fixture.");
    Object.assign(fixture.employee, { training: await train(fixture) });
    expect(() => apply(fixture)).toThrow(/successful training/);

    fixture.complete.mockReset()
      .mockResolvedValueOnce("An anecdote.")
      .mockResolvedValueOnce("The primary sourcebook suggests it.");
    expect((await train(fixture)).passed).toBe(false);

    fixture.complete.mockReset().mockResolvedValueOnce("Anecdote.").mockResolvedValueOnce("Primary source.");
    Object.assign(fixture.employee, { training: await train(fixture) });
    fixture.files.set("analyst/SOUL.md", "The baseline was edited.");
    expect(() => apply(fixture)).toThrow(/changed since/);
    fixture.params.skill = "external arbitrary path";
    await expect(train(fixture)).rejects.toThrow(/approved prompt skill/);
    expect(fixture.complete).toHaveBeenCalledTimes(2);
  });

  it("stops a cancelled comparison before submitting the candidate", async () => {
    const fixture = trainingFixture();
    const controller = new AbortController();
    fixture.complete.mockReset().mockImplementationOnce(async () => {
      controller.abort();
      return "Baseline";
    });
    await expect(train({ ...fixture, signal: controller.signal })).rejects.toThrow();
    expect(fixture.complete).toHaveBeenCalledTimes(1);
    expect(fixture.files.size).toBe(1);
  });

  it("preserves the latest live coaching while testing another change and restores it on regression", async () => {
    const fixture = trainingFixture();
    Object.assign(fixture.employee, { training: await train(fixture) });
    apply(fixture);
    const liveBeforeNewCandidate = buildPrompt(fixture.agent, fixture.files);
    const followup = {
      ...fixture,
      params: { ...fixture.params, skill: "quality-check", model: "local:alternate", instructions: "" },
      complete: vi.fn().mockResolvedValueOnce("Baseline.").mockResolvedValueOnce("Primary source."),
      now: NOW + 1,
    };
    Object.assign(fixture.employee, { training: await train(followup) });
    expect(buildPrompt(fixture.agent, fixture.files)).toBe(liveBeforeNewCandidate);
    apply(followup);
    expect(fixture.employee.skills).toEqual(["research", "source-review", "quality-check"]);
    for (const [index, error] of ["HTTP 429", "Empty response", "Empty response", "Empty response"].entries()) {
      record(fixture.employee, { runId: `run-${index}`, model: "local:alternate", ok: false, error }, NOW + 2 + index);
      if (index < 3) expect(shouldRollback(fixture.employee)).toBe(false);
    }
    expect(shouldRollback(fixture.employee)).toBe(true);
    rollback(followup);
    expect(buildPrompt(fixture.agent, fixture.files)).toBe(liveBeforeNewCandidate);
    expect(fixture.agent.settings.model).toBe("local/candidate");
    expect(fixture.employee.skills).toEqual(["research", "source-review"]);
  });
});

describe("HR review", () => {
  it("aggregates actual outcomes, detects repeated failures, and proposes upcoming staffing and advancement", () => {
    const experienced = employee({ agentId: "experienced", name: "Experienced", completed: 12 });
    const person = employee({ probationUntil: NOW + DAY });
    const office = {
      policy: { idleDays: [7, 14, 30, 60, 90] },
      employees: [person, experienced],
      requests: [{ id: "request", status: "planned", dueAt: NOW + DAY, role: "Researcher", project: "Spring inventory",
        skills: ["research"], cost: 4 }],
      reports: [],
    };
    const failed = { runId: "first", model: "local:baseline", ok: false, error: "JSON parse error request 1", durationMs: 200 };
    record(person, failed, NOW - DAY);
    record(person, failed, NOW - DAY);
    record(person, { ...failed, runId: "second", error: "Parse error request 2", durationMs: 600 }, NOW - DAY);
    record(person, { runId: "third", model: "local:baseline", ok: true, durationMs: 400 }, NOW);
    const report = review(office, NOW, { models: ["local:baseline", "local:alternate"] });
    expect(person).toMatchObject({
      completed: 1, failed: 2, averageDurationMs: 400, costPerCompleted: 8,
      duplicateIds: ["experienced"], errorPatterns: [{ error: "Invalid response format", count: 2 }],
      review: expect.stringMatching(/Probation.*1 completed, 2 failed/),
    });
    expect(experienced).toHaveProperty("advancement", expect.stringContaining("senior role"));
    expect(report.text).toContain("1 completed, 2 failed");
    expect(report.text).toContain("Spring inventory / Researcher");
    expect(report.text).toContain("review 2 active candidate(s)");
  });

  it("proposes declining idle coverage only after checking replacement skills and upcoming work", () => {
    const idle = employee({ lastActiveAt: NOW - 91 * DAY });
    const peer = employee({ agentId: "backup", name: "Backup", lastActiveAt: NOW });
    const office = {
      policy: { idleDays: [7, 14, 30, 60, 90] },
      employees: [idle, peer],
      requests: [] as object[],
      reports: [],
    };
    review(office, NOW);
    expect(idle).toHaveProperty("recommendations", expect.arrayContaining([expect.stringContaining("explicit approval")]));

    idle.skills.push("sole expert");
    review(office, NOW);
    expect(idle).toHaveProperty("recommendations", expect.arrayContaining([expect.stringContaining("unique skills")]));

    office.requests.push({ status: "planned", dueAt: NOW + DAY, role: "Researcher", skills: ["sole expert"], cost: 1 });
    review(office, NOW);
    expect(idle).toHaveProperty("recommendations", expect.arrayContaining([expect.stringContaining("Keep coverage")]));
    expect(idle).not.toHaveProperty("recommendations", expect.arrayContaining([expect.stringContaining("explicit approval")]));
  });
});
