"use strict";

const DAY = 24 * 60 * 60 * 1_000;
const DEFAULT_IDLE_DAYS = [7, 14, 30, 60, 90];
const OPEN_REQUESTS = new Set(["planned", "pending", "running"]);

function normalized(value) {
  return value?.trim().toLowerCase() || "";
}

function skillsOf(employee) {
  return new Set(employee.skills.map(normalized).filter(Boolean));
}

function fits(employee, request, employeeSkills) {
  return Boolean(normalized(employee.role) && normalized(employee.role) === normalized(request.role))
    && request.skills.every((skill) => employeeSkills.has(normalized(skill)));
}

function overlapping(employee, peer, employeeSkills, peerSkills) {
  const department = normalized(employee.department);
  const project = normalized(employee.project);
  if ((department || project || peer.department || peer.project)
    && !(department && department === normalized(peer.department))
    && !(project && project === normalized(peer.project))) return false;
  const role = normalized(employee.role);
  if (role && role === normalized(peer.role)) return true;
  const commonSkills = [...employeeSkills].filter((skill) => peerSkills.has(skill)).length;
  return commonSkills >= 2 && commonSkills / Math.max(employeeSkills.size, peerSkills.size) >= 0.6;
}

function inactivityRecommendation(employee, office, uniqueSkills, projects, backups) {
  if (employee.protected) return "";
  const idleDays = office.policy?.idleDays?.length === 5 ? office.policy.idleDays : DEFAULT_IDLE_DAYS;
  const days = employee.inactivityDays;
  if (days < idleDays[0]) return "";
  if (employee.status === "archived" && days < idleDays[4]) return "";
  const prefix = `${days} days without a recorded run.`;
  if (projects.length) return `${prefix} Keep coverage for ${projects.length} open staffing request(s) this employee could support.`;
  if (uniqueSkills.length) return `${prefix} Check coverage for unique skills before changing status: ${uniqueSkills.join(", ")}.`;
  if (days >= idleDays[2] && !backups.length) return `${prefix} Identify an active backup before a lifecycle change.`;
  if (days >= idleDays[4]) return `${prefix} Consider permanent deletion after a knowledge handoff and explicit approval.`;
  if (days >= idleDays[3]) return `${prefix} Consider archiving after a knowledge handoff.`;
  if (days >= idleDays[2] && employee.status === "active") return `${prefix} Consider moving to standby.`;
  if (days >= idleDays[1]) return `${prefix} Evaluate a transfer to current work.`;
  return `${prefix} Review the cause and planned work.`;
}

function modelRecommendation(employee, backups, models) {
  const training = employee.training;
  if (training?.passed && !training.applied && training.model !== employee.model) {
    return training.instructions || training.skill
      ? `The tested combination of ${training.model} and coaching changes passed. Review it before activation.`
      : `${training.model} passed the isolated comparison. Review the test before changing the default model.`;
  }
  if (employee.failed < 3 || employee.failed <= employee.completed / 4) return "";
  const alternatives = backups.filter((peer) => peer.model !== employee.model && models.includes(peer.model)
    && peer.completed >= 3 && peer.failed <= peer.completed / 4);
  const model = alternatives.sort((a, b) => b.completed - a.completed)[0]?.model
    || models.find((candidate) => candidate !== employee.model);
  if (!model) return "";
  return `Compare ${model} with the current model on the same isolated task before considering a model change.`;
}

function advancementProposal(employee, backups, uniqueSkills) {
  if (employee.protected || employee.status !== "active" || employee.probationUntil) return "";
  const { completed, failed } = employee;
  const total = completed + failed;
  if (completed >= 12 && failed / total <= 0.1) {
    return "Consider a senior role or mentoring assignment based on consistent delivery.";
  }
  if (total >= 5 && failed / total >= 0.35 && uniqueSkills.length) {
    return `Consider a role focused on demonstrated coverage needs: ${uniqueSkills.join(", ")}.`;
  }
  if (total >= 5 && backups.length && failed / total >= 0.35) {
    return "Review role fit and consider a different assignment with a representative trial task.";
  }
  return "";
}

function reviewEmployee(employee, office, now, modelOptions, allSkills, openRequests) {
  const currentSkills = allSkills.get(employee.agentId);
  const activePeers = office.employees.filter((peer) => peer.agentId !== employee.agentId && peer.status === "active");
  const backups = activePeers.filter((peer) => overlapping(employee, peer, currentSkills, allSkills.get(peer.agentId)));
  const uniqueSkills = [...currentSkills].filter((skill) => !activePeers.some((peer) => allSkills.get(peer.agentId).has(skill)));
  const projects = openRequests.filter((request) => request.agentId === employee.agentId
    || fits(employee, request, currentSkills));
  const total = employee.completed + employee.failed;
  const activityStart = employee.lastActiveAt ?? employee.joinedAt;
  employee.inactivityDays = Math.max(0, Math.floor((now - activityStart) / DAY));
  employee.lastReviewedAt = now;
  employee.duplicateIds = backups.map((peer) => peer.agentId);
  employee.costPerCompleted = employee.cost > 0 && employee.completed > 0
    ? Math.round((employee.cost / employee.completed) * 100) / 100
    : null;
  employee.advancement = advancementProposal(employee, backups, uniqueSkills);

  const review = [];
  if (employee.probationUntil) {
    const outcome = total === 0 ? "Awaiting a representative assignment."
      : employee.failed > employee.completed ? "Review delivery before confirming role fit."
        : "Review initial delivery and remaining questions.";
    review.push(`Probation. ${outcome}`);
  }
  review.push(total === 0 ? "No recorded runs to review."
    : `${employee.completed} completed, ${employee.failed} failed (${Math.round((employee.completed / total) * 100)}% completion).`);
  if (Number.isFinite(employee.averageDurationMs)) {
    review.push(`Mean run duration ${(employee.averageDurationMs / 1_000).toFixed(1)} s.`);
  }
  if (employee.errorPatterns?.length) {
    review.push(`Recurring errors: ${employee.errorPatterns.map(({ error, count }) => `${error} (${count})`).join(", ")}.`);
  }
  if (employee.cost > 0) {
    review.push(`${employee.cost} staffing credits${employee.costPerCompleted === null ? "." : ` (${employee.costPerCompleted} credits per completed run).`}`);
  }
  employee.review = review.join(" ");

  const recommendations = [];
  const inactive = inactivityRecommendation(employee, office, uniqueSkills, projects, backups);
  if (inactive) recommendations.push(inactive);
  if (backups.length) recommendations.push(`Review overlapping roles or skills with ${backups.map((peer) => peer.name).join(", ")}.`);
  if (employee.advancement) recommendations.push(employee.advancement);
  if (employee.cost > 0 && total >= 5 && employee.failed > employee.completed) {
    recommendations.push("Review staffing credits against delivered work before committing more capacity.");
  }
  if (employee.errorPatterns?.length && !currentSkills.has("quality-check")) {
    recommendations.push("Test the quality-check skill on a task that previously failed.");
  }
  if (employee.errorPatterns?.length) {
    recommendations.push("Clarify instructions for the recurring failure and compare both prompts on the same task.");
  }
  if (projects.length && !currentSkills.has("task-planning")) {
    recommendations.push("Consider testing task-planning before the upcoming assignment.");
  }
  const model = modelRecommendation(employee, backups, modelOptions);
  if (model) recommendations.push(model);
  if (employee.training && !employee.training.passed && !employee.training.applied) {
    recommendations.push(employee.training.comparison?.rolledBackAt
      ? "The latest applied training was rolled back. Review the baseline before drafting another change."
      : "The latest comparison did not show an improvement. Refine the change or choose a more discriminating test task.");
  }
  employee.recommendations = recommendations;
}

function staffingNotes(office, allSkills, now) {
  return office.requests.filter((request) => request.status === "planned" && Number.isFinite(request.dueAt)
      && Number.isFinite(new Date(request.dueAt).getTime()))
    .sort((a, b) => a.dueAt - b.dueAt).slice(0, 5).map((request) => {
      const candidates = office.employees.filter((employee) => employee.status === "active" && !employee.protected
        && fits(employee, request, allSkills.get(employee.agentId)));
      const date = new Date(request.dueAt).toISOString().slice(0, 10);
      const timing = request.dueAt < now ? `past due since ${date}` : `due ${date}`;
      const coverage = candidates.length ? `review ${candidates.length} active candidate(s)` : "review coverage and staffing approval";
      return `• ${request.project || "Unassigned project"} / ${request.role}, ${timing}: ${coverage}. Estimated staffing cost ${request.cost} credits.`;
    });
}

function review(office, now, { models = [] } = {}) {
  const allSkills = new Map(office.employees.map((employee) => [employee.agentId, skillsOf(employee)]));
  const openRequests = office.requests.filter((request) => OPEN_REQUESTS.has(request.status));
  const counts = { active: 0, standby: 0, archived: 0 };
  for (const employee of office.employees) {
    counts[employee.status] += 1;
    reviewEmployee(employee, office, now, models, allSkills, openRequests);
  }
  const today = Math.floor(now / DAY);
  const totals = { completed: 0, failed: 0 };
  for (const employee of office.employees) {
    for (const [date, counts] of Object.entries(employee.activity?.daily || {})) {
      if (Number(date) < today - 6 || Number(date) > today) continue;
      totals.completed += counts.completed;
      totals.failed += counts.failed;
    }
  }
  const planning = staffingNotes(office, allSkills, now);
  const recommendations = office.employees.filter((employee) => employee.recommendations.length)
    .slice(0, 12).map((employee) => `• ${employee.name}: ${employee.recommendations.slice(0, 2).join(" ")}`);
  const committedCost = office.employees.filter((employee) => employee.status !== "archived")
    .reduce((sum, employee) => sum + employee.cost, 0);
  const report = {
    at: now,
    text: [
      "Weekly HR report",
      `${counts.active} active, ${counts.standby} on standby, ${counts.archived} archived. ${committedCost} staffing credits committed.`,
      `Runs across the last seven UTC dates: ${totals.completed} completed, ${totals.failed} failed.`,
      ...planning,
      ...recommendations,
    ].join("\n"),
  };
  office.reports.push(report);
  if (office.reports.length > 12) office.reports.splice(0, office.reports.length - 12);
  return report;
}

module.exports = { review };
