import { afterEach, describe, expect, it } from "vitest";
import {
  localizeAuditAction, localizeAuditDetail, localizeEmployeeReview,
  localizeRecommendation, localizeStaffingReason, localizeWeeklyReport,
} from "@/features/office/hr/hrMessages";

const originalLanguage = document.documentElement.lang;
afterEach(() => {
  document.documentElement.lang = originalLanguage;
});

const review = "Probation. Review initial delivery and remaining questions. 1234 completed, 8 failed (99% completion). Mean run duration 1.5 s. Recurring errors: Provider rate limit (2). 12 staffing credits (0.25 credits per completed run).";
const report = [
  "Weekly HR report",
  "1 active, 0 on standby, 2 archived. 1234 staffing credits committed.",
  "Runs across the last seven UTC dates: 5 completed, 2 failed.",
  "• Unassigned project / Lead QA, due 2026-12-23: review 1 active candidate(s). Estimated staffing cost 4 credits.",
  "• Analyst: West: 14 days without a recorded run. Evaluate a transfer to current work. Review overlapping roles or skills with A. Smith.",
].join("\n");

describe("localized HR records", () => {
  it("uses the stored messages unchanged in English", () => {
    document.documentElement.lang = "en";
    expect(localizeEmployeeReview(review)).toBe(review);
    expect(localizeWeeklyReport(report)).toBe(report);
    expect(localizeAuditDetail("probation", `analyst · ${review}`)).toBe(`analyst · ${review}`);
  });

  it("localizes existing reviews and reports while preserving names, skills, models and assignments", () => {
    document.documentElement.lang = "nl";
    expect(localizeEmployeeReview(review)).toBe(
      "Proeftijd. Beoordeel het eerste geleverde werk en de openstaande vragen. 1.234 voltooid, 8 mislukt (99% voltooid). Gemiddelde uitvoeringsduur 1,5 s. Terugkerende fouten: Aanvraaglimiet van de provider (2). 12 personeelscredits (0,25 credits per voltooide uitvoering).",
    );
    expect(localizeWeeklyReport(report)).toBe([
      "Wekelijks HR-rapport",
      "1 actief, 0 stand-by, 2 gearchiveerd. 1.234 personeelscredits gereserveerd.",
      "Uitvoeringen in de afgelopen zeven dagen (UTC): 5 voltooid, 2 mislukt.",
      "• Unassigned project / Lead QA, deadline 23-12-2026: beoordeel één actieve kandidaat. Geschatte personeelskosten 4 credits.",
      "• Analyst: West: 14 dagen zonder geregistreerde uitvoering. Beoordeel of overplaatsing naar lopend werk mogelijk is. Beoordeel overlap in rollen of vaardigheden met A. Smith.",
    ].join("\n"));
    expect(localizeRecommendation("Compare model/large.3 with the current model on the same isolated task before considering a model change."))
      .toContain("model/large.3");
    expect(localizeAuditDetail("apply", "analyst · model model/large.3 · skills quality-check"))
      .toBe("analyst · model model/large.3 · vaardigheden quality-check");
  });

  it("localizes recognized audit and staffing messages and preserves unknown records", () => {
    document.documentElement.lang = "nl";
    expect(localizeAuditAction("policy")).toBe("Beleid bijgewerkt");
    expect(localizeAuditDetail("hire", "agent-1 · id-2 · temporary · Quality / Inventory · 1234 credits"))
      .toBe("agent-1 · id-2 · tijdelijk · Quality / Inventory · 1.234 credits");
    expect(localizeStaffingReason("Scheduled for staffing review.")).toBe("Ingepland voor personeelsbeoordeling.");
    expect(localizeAuditDetail("future-action", "Scheduled for staffing review.")).toBe("Scheduled for staffing review.");
    expect(localizeStaffingReason("unrecognized remote failure")).toBe("unrecognized remote failure");
    expect(localizeEmployeeReview("Local review. No recorded runs to review.")).toBe("Local review. No recorded runs to review.");
  });
});
