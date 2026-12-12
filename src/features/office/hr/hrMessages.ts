import { getLocale, plural, t, tError } from "@/i18n";
import { hrNumber } from "./hrUi";

const staffingReasons = new Set([
  "Scheduled for staffing review.",
  "Awaiting staffing review.",
  "Department lead request awaiting operator approval.",
  "Matching specialist identified for future staffing review.",
  "No available specialist matches this work. A new hire requires approval.",
  "Assigned to an available specialist.",
  "New specialist provisioned and assigned.",
  "Assignment completed.",
  "Assignment interrupted. Check the task history.",
  "Planned staffing is due. Review before dispatch.",
  "Declined by the operator.",
  "Could not dispatch the assignment.",
]);

export function localizeStaffingReason(reason: string) {
  return staffingReasons.has(reason) ? t(reason) : tError(reason);
}

// The adapter stores completed English messages. Recognize its templates at the
// display boundary so older records remain usable and interpolated data stays intact.
const reviewSentences = new Set([
  "Probation started.",
  "Probation.",
  "Awaiting a representative assignment.",
  "Review delivery before confirming role fit.",
  "Review initial delivery and remaining questions.",
  "No recorded runs to review.",
]);

const errorCategories = new Set([
  "Cancelled run", "Provider rate limit", "Provider authentication", "Provider connection",
  "Execution timeout", "Context limit", "Model unavailable", "Invalid response format",
  "Empty response", "Tool execution error", "Execution error",
]);

function localizeReviewSentence(sentence: string) {
  if (reviewSentences.has(sentence)) return t(sentence);
  let match = /^(\d+) completed, (\d+) failed \((\d+)% completion\)\.$/.exec(sentence);
  if (match) return t("{done} completed, {failed} failed ({percent}% completion).", {
    done: hrNumber(Number(match[1])), failed: hrNumber(Number(match[2])), percent: hrNumber(Number(match[3])),
  });
  match = /^Mean run duration (\d+\.\d) s\.$/.exec(sentence);
  if (match) return t("Mean run duration {seconds} s.", { seconds: match[1].replace(".", ",") });
  match = /^Recurring errors: (.+)\.$/.exec(sentence);
  if (match) {
    const errors = match[1].split(", ").map((error) => {
      const known = /^(.+) \((\d+)\)$/.exec(error);
      return known && errorCategories.has(known[1]) ? `${t(known[1])} (${hrNumber(Number(known[2]))})` : error;
    }).join(", ");
    return t("Recurring errors: {errors}.", { errors });
  }
  match = /^(\d+) staffing credits(?: \((\d+(?:\.\d+)?) credits per completed run\))?\.$/.exec(sentence);
  if (match) {
    const credits = Number(match[1]);
    return match[2] ? t("{credits} staffing credits ({rate} credits per completed run).", { credits: hrNumber(credits), rate: hrNumber(Number(match[2])) })
      : plural(credits, "One staffing credit.", "{count} staffing credits.");
  }
  return undefined;
}

export function localizeEmployeeReview(review: string) {
  if (getLocale() !== "nl") return review;
  const sentences = review.split(/(?<=\.) /).map(localizeReviewSentence);
  return sentences.every(Boolean) ? sentences.join(" ") : review;
}

const recommendations = new Set([
  "Identify an active backup before a lifecycle change.",
  "Consider permanent deletion after a knowledge handoff and explicit approval.",
  "Consider archiving after a knowledge handoff.",
  "Consider moving to standby.",
  "Evaluate a transfer to current work.",
  "Review the cause and planned work.",
  "Consider a senior role or mentoring assignment based on consistent delivery.",
  "Review role fit and consider a different assignment with a representative trial task.",
  "Review staffing credits against delivered work before committing more capacity.",
  "Test the quality-check skill on a task that previously failed.",
  "Clarify instructions for the recurring failure and compare both prompts on the same task.",
  "Consider testing task-planning before the upcoming assignment.",
  "The latest applied training was rolled back. Review the baseline before drafting another change.",
  "The latest comparison did not show an improvement. Refine the change or choose a more discriminating test task.",
]);

const recommendationTemplates = [
  [/^Check coverage for unique skills before changing status: (.+)\.$/, "Check coverage for unique skills before changing status: {value}."],
  [/^The tested combination of (.+) and coaching changes passed\. Review it before activation\.$/, "The tested combination of {value} and coaching changes passed. Review it before activation."],
  [/^(.+) passed the isolated comparison\. Review the test before changing the default model\.$/, "{value} passed the isolated comparison. Review the test before changing the default model."],
  [/^Compare (.+) with the current model on the same isolated task before considering a model change\.$/, "Compare {value} with the current model on the same isolated task before considering a model change."],
  [/^Consider a role focused on demonstrated coverage needs: (.+)\.$/, "Consider a role focused on demonstrated coverage needs: {value}."],
  [/^Review overlapping roles or skills with (.+)\.$/, "Review overlapping roles or skills with {value}."],
] as const;

function translateRecommendation(text: string): string | undefined {
  const inactivity = /^(\d+) days without a recorded run\. (.+)$/.exec(text);
  const advice = inactivity?.[2] ?? text;
  const openRequests = /^Keep coverage for (\d+) open staffing request\(s\) this employee could support\.$/.exec(advice);
  let translated = recommendations.has(advice) ? t(advice) : undefined;
  if (openRequests) {
    translated = plural(Number(openRequests[1]), "Maintain coverage for the open staffing request this employee could support.",
      "Maintain coverage for {count} open staffing requests this employee could support.");
  }
  if (!translated) {
    for (const [pattern, source] of recommendationTemplates) {
      const match = pattern.exec(advice);
      if (match) {
        translated = t(source, { value: match[1] });
        break;
      }
    }
  }
  return inactivity && translated ? t("{days} days without a recorded run. {advice}", { days: hrNumber(Number(inactivity[1])), advice: translated })
    : translated;
}

export function localizeRecommendation(text: string) {
  return getLocale() === "nl" ? translateRecommendation(text) ?? text : text;
}

function localizeReportBullet(line: string) {
  const staffing = /^• (.+), (past due since|due) (\d{4}-\d{2}-\d{2}): (review \d+ active candidate\(s\)|review coverage and staffing approval)\. Estimated staffing cost (\d+) credits\.$/.exec(line);
  if (staffing) {
    const [, assignment, timing, isoDate, coverage, cost] = staffing;
    const date = new Date(`${isoDate}T00:00:00.000Z`).toLocaleDateString("nl-NL", { timeZone: "UTC" });
    const candidateCount = /^review (\d+) active candidate\(s\)$/.exec(coverage);
    return t("• {assignment}, {timing}: {coverage}. Estimated staffing cost {credits} credits.", {
      assignment,
      timing: t(timing === "due" ? "due {date}" : "past due since {date}", { date }),
      coverage: candidateCount ? plural(Number(candidateCount[1]), "review one active candidate", "review {count} active candidates")
        : t("review coverage and staffing approval"),
      credits: hrNumber(Number(cost)),
    });
  }
  // Names may contain punctuation, and a report includes at most two recommendations per employee.
  for (const colon of line.matchAll(/: /g)) {
    const start = colon.index + 2;
    const advice = line.slice(start);
    for (const period of advice.matchAll(/\. /g)) {
      const first = translateRecommendation(advice.slice(0, period.index + 1));
      const second = first && translateRecommendation(advice.slice(period.index + 2));
      if (first && second) return `${line.slice(0, start)}${first} ${second}`;
    }
    const translated = translateRecommendation(advice);
    if (translated) return `${line.slice(0, start)}${translated}`;
  }
  return line;
}

export function localizeWeeklyReport(text: string) {
  if (getLocale() !== "nl") return text;
  const lines = text.split("\n");
  if (lines[0] !== "Weekly HR report") return text;
  return lines.map((line) => {
    if (line === "Weekly HR report") return t("Weekly HR report");
    const staffing = /^(\d+) active, (\d+) on standby, (\d+) archived\. (\d+) staffing credits committed\.$/.exec(line);
    if (staffing) return t("{active} active, {standby} on standby, {archived} archived. {credits} staffing credits committed.", {
      active: hrNumber(Number(staffing[1])), standby: hrNumber(Number(staffing[2])),
      archived: hrNumber(Number(staffing[3])), credits: hrNumber(Number(staffing[4])),
    });
    const runs = /^Runs across the last seven UTC dates: (\d+) completed, (\d+) failed\.$/.exec(line);
    if (runs) return t("Runs across the last seven UTC dates: {done} completed, {failed} failed.", {
      done: hrNumber(Number(runs[1])), failed: hrNumber(Number(runs[2])),
    });
    return line.startsWith("• ") ? localizeReportBullet(line) : line;
  }).join("\n");
}

const auditLabels: Readonly<Record<string, string>> = {
  approve: "Staffing approved", archive: "Profile archived", "automatic rollback": "Automatic rollback",
  apply: "Coaching applied", budget: "Budget", completed: "Assignment completed", delete: "Profile dismissed",
  due: "Staffing due", evaluation: "Coaching evaluated", "evaluation failed": "Evaluation failed",
  "evaluation started": "Evaluation started", failed: "Assignment failed", hire: "Profile hired",
  "lead request": "Department lead requested staff", "lead authorized": "Department lead authorized",
  "lead removed": "Department lead authorization removed", "department guidance": "Department onboarding guidance changed",
  interrupted: "Evaluation interrupted", policy: "Policy updated", probation: "Probation review",
  protection: "Profile protection", reassign: "Employee reassigned", reject: "Staffing declined",
  request: "Staffing requested", restore: "Profile restored", review: "HR review",
  rollback: "Coaching rolled back", "rollback blocked": "Rollback blocked", roster: "Roster synchronized",
  standby: "Profile moved to standby", transfer: "Work handed over",
};

export function localizeAuditAction(action: string) {
  if ((getLocale() === "nl" || action.startsWith("lead ") || action === "department guidance") &&
    Object.hasOwn(auditLabels, action)) return t(auditLabels[action]);
  return action.replace(/[_-]/g, " ");
}

export function localizeAuditDetail(action: string, detail: string) {
  if (getLocale() !== "nl") return detail;
  let match: RegExpExecArray | null;
  switch (action) {
    case "review":
      match = /^Reviewed (\d+) profiles and generated the weekly report\.$/.exec(detail);
      return match ? plural(Number(match[1]), "Reviewed one profile and generated the weekly report.", "Reviewed {count} profiles and generated the weekly report.") : detail;
    case "interrupted":
      match = /^Training interrupted · (.+)$/.exec(detail);
      return match ? t("Training interrupted · {id}", { id: match[1] }) : detail;
    case "probation":
      match = /^(.+?) · (.+)$/.exec(detail);
      return match ? `${match[1]} · ${localizeEmployeeReview(match[2])}` : detail;
    case "standby":
    case "archive":
      match = /^Temporary appointment ended · (.+)$/.exec(detail);
      if (match && action === "standby") return t("Temporary appointment ended · {id}", { id: match[1] });
      match = /^(.+) is (standby|archived)\.$/.exec(detail);
      return match ? t(match[2] === "standby" ? "{id} is standby." : "{id} is archived.", { id: match[1] }) : detail;
    case "automatic rollback":
      match = /^Failure rate increased after coaching · (.+)$/.exec(detail);
      return match ? t("Failure rate increased after coaching · {id}", { id: match[1] }) : detail;
    case "rollback blocked":
      match = /^(.+?) · (.+)$/.exec(detail);
      return match ? `${match[1]} · ${tError(match[2])}` : detail;
    case "apply":
    case "rollback":
      match = /^(.+?) · model (.*?) · skills (.+)$/.exec(detail);
      return match ? t("{id} · model {model} · skills {skills}", { id: match[1], model: match[2], skills: match[3] === "none" ? t("none") : match[3] }) : detail;
    case "evaluation":
      match = /^(.+) · (improved|no improvement)$/.exec(detail);
      return match ? `${match[1]} · ${t(match[2])}` : detail;
    case "hire":
      match = /^(.+?) · (.+?) · (temporary|permanent) · (.+) · (\d+) credits$/.exec(detail);
      return match ? t("{agent} · {request} · {contract} · {assignment} · {credits} credits", {
        agent: match[1], request: match[2], contract: t(match[3]), assignment: match[4], credits: hrNumber(Number(match[5])),
      }) : detail;
    case "request":
    case "approve":
    case "reject":
      match = /^(.+?) · (pending|running|completed|failed|rejected|planned)(?: · (.+))?$/.exec(detail);
      return match ? `${match[1]} · ${t(match[2])}${match[3] ? ` · ${match[3]}` : ""}` : detail;
    case "roster":
      return detail === "Synchronized profile names and roles." ? t(detail) : detail;
    case "policy":
      match = /^Idle days (\d+(?:\/\d+)*)\. Automatic temporary hiring (on|off), coaching (on|off)\. (\d+) departments, (\d+) projects, (\d+) protected\.$/.exec(detail);
      return match ? t("Idle days {days}. Automatic temporary hiring {hiring}, coaching {coaching}. {departments} departments, {projects} projects, {protected} protected.", {
        days: match[1].split("/").map((days) => hrNumber(Number(days))).join("/"),
        hiring: t(match[2]), coaching: t(match[3]), departments: hrNumber(Number(match[4])),
        projects: hrNumber(Number(match[5])), protected: hrNumber(Number(match[6])),
      }) : detail;
    case "budget":
      match = /^Removed (department|project) limit · (.+)$/.exec(detail);
      if (match) return t(match[1] === "department" ? "Removed department limit · {name}" : "Removed project limit · {name}", { name: match[2] });
      match = /^(department|project) · (.+) · (\d+) credits(?: · (\d+) places)?$/.exec(detail);
      if (!match) return detail;
      return `${t(match[1])} · ${match[2]} · ${t("{count} credits", { count: hrNumber(Number(match[3])) })}${match[4]
        ? ` · ${plural(Number(match[4]), "{count} place", "{count} places")}` : ""}`;
    case "protection":
      match = /^(.+) · (protected|protection removed)$/.exec(detail);
      return match ? `${match[1]} · ${t(match[2])}` : detail;
    case "transfer":
      match = /^Handed over (\d+) outstanding assignments from (.+) to (.+)\.$/.exec(detail);
      return match ? plural(Number(match[1]), "Handed over one outstanding assignment from {from} to {to}.",
        "Handed over {count} outstanding assignments from {from} to {to}.", { from: match[2], to: match[3] }) : detail;
    case "reassign":
      match = /^Reassigned (.+)\.$/.exec(detail);
      return match ? t("Reassigned {id}.", { id: match[1] }) : detail;
    case "restore":
      match = /^Restored (.+) and renewed the temporary appointment for 30 days\.$/.exec(detail);
      if (match) return t("Restored {id} and renewed the temporary appointment for 30 days.", { id: match[1] });
      match = /^Restored (.+)\.$/.exec(detail);
      return match ? t("Restored {id}.", { id: match[1] }) : detail;
    case "delete":
      match = /^Permanently dismissed (.+)\.$/.exec(detail);
      return match ? t("Permanently dismissed {id}.", { id: match[1] }) : detail;
    default:
      return detail;
  }
}
