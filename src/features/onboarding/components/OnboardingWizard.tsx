import { t, tError } from "@/i18n";
import { LanguageSelect } from "@/i18n/LanguageSelect";
/**
 * OnboardingWizard — Step-based onboarding flow for new Hermes3D users.
 *
 * Renders a modal overlay with step navigation, progress indicator,
 * and content slots for each onboarding phase.  Designed to be mounted
 * at the app root and dismissed once complete or skipped.
 */
import { useCallback, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";

import {
  getNextStep,
  getPrevStep,
  getStepIndex,
  ONBOARDING_STEPS,
  type OnboardingStepId,
} from "@/features/onboarding/types";
import { WelcomeStep } from "@/features/onboarding/components/WelcomeStep";
import { PrerequisitesStep } from "@/features/onboarding/components/PrerequisitesStep";
import { ConnectStep } from "@/features/onboarding/components/ConnectStep";
import { AgentsStep } from "@/features/onboarding/components/AgentsStep";
import { CompanyStep } from "@/features/onboarding/components/CompanyStep";
import { CompleteStep } from "@/features/onboarding/components/CompleteStep";

export type OnboardingWizardProps = {
  /** Whether the gateway is currently connected. */
  gatewayConnected: boolean;
  /** Number of agents discovered. */
  agentCount: number;
  /** Gateway URL (for the connect step). */
  gatewayUrl: string;
  /** Gateway token (for the connect step). */
  token: string;
  /** Callbacks for the connect step. */
  onGatewayUrlChange: (value: string) => void;
  onTokenChange: (value: string) => void;
  onConnect: () => void;
  /** Persists finishing or skipping the wizard for the shared office. */
  onComplete: () => void;
  completing?: boolean;
  completionError?: string | null;
  onReturnToOffice?: () => void;
  /** Opens the reusable company builder. */
  onOpenCompanyBuilder: () => void;
  initialStep?: OnboardingStepId;
  initialCompletedSteps?: OnboardingStepId[];
  createdCompanyName?: string | null;
  companyCreated?: boolean;
  /** Connection error message, if any. */
  connectionError: string | null;
  /** Whether we're currently connecting. */
  connecting: boolean;
};

export const OnboardingWizard = ({
  gatewayConnected,
  agentCount,
  gatewayUrl,
  token,
  onGatewayUrlChange,
  onTokenChange,
  onConnect,
  onComplete,
  completing = false,
  completionError,
  onReturnToOffice,
  onOpenCompanyBuilder,
  initialStep = "welcome",
  initialCompletedSteps,
  createdCompanyName = null,
  companyCreated = false,
  connectionError,
  connecting,
}: OnboardingWizardProps) => {
  const [currentStep, setCurrentStep] = useState<OnboardingStepId>(initialStep);
  const [completedSteps, setCompletedSteps] = useState<Set<OnboardingStepId>>(
    () => new Set(initialCompletedSteps ?? []),
  );

  const stepIndex = useMemo(() => getStepIndex(currentStep), [currentStep]);
  const currentStepDef = ONBOARDING_STEPS[stepIndex];
  const totalSteps = ONBOARDING_STEPS.length;

  const markComplete = useCallback(
    (stepId: OnboardingStepId) => {
      setCompletedSteps((prev) => {
        const next = new Set(prev);
        next.add(stepId);
        return next;
      });
    },
    [],
  );

  const goNext = useCallback(() => {
    markComplete(currentStep);
    const next = getNextStep(currentStep);
    if (next) {
      setCurrentStep(next);
    } else {
      onComplete();
    }
  }, [currentStep, markComplete, onComplete]);

  const goPrev = useCallback(() => {
    const prev = getPrevStep(currentStep);
    if (prev) setCurrentStep(prev);
  }, [currentStep]);

  const canGoNext = useMemo(() => {
    // Connect step requires gateway connection before proceeding
    if (currentStep === "connect" && !gatewayConnected) return false;
    return true;
  }, [currentStep, gatewayConnected]);

  const renderStepContent = () => {
    switch (currentStep) {
      case "welcome":
        return <WelcomeStep />;
      case "prerequisites":
        return <PrerequisitesStep />;
      case "connect":
        return (
          <ConnectStep
            gatewayUrl={gatewayUrl}
            token={token}
            onGatewayUrlChange={onGatewayUrlChange}
            onTokenChange={onTokenChange}
            onConnect={onConnect}
            connected={gatewayConnected}
            connecting={connecting}
            error={connectionError}
          />
        );
      case "agents":
        return <AgentsStep agentCount={agentCount} connected={gatewayConnected} />;
      case "company":
        return (
          <CompanyStep
            connected={gatewayConnected}
            agentCount={agentCount}
            onOpenCompanyBuilder={onOpenCompanyBuilder}
          />
        );
      case "complete":
        return (
          <CompleteStep
            companyCreated={companyCreated}
            companyName={createdCompanyName}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={t("Office onboarding")} aria-busy={completing} className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="relative mx-4 flex h-[min(92vh,640px)] w-full max-w-[560px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0d1117] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              {t(currentStepDef?.title ?? "Onboarding")}
            </h2>
            <p className="mt-0.5 text-xs text-white/60">
              {currentStepDef ? t(currentStepDef.description) : null}
            </p>
          </div>
          <div className="ml-3 flex shrink-0 items-center gap-2 text-white/70">
            <LanguageSelect />
            <button
              type="button"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/50 transition-colors hover:bg-white/10 hover:text-white"
              onClick={onComplete}
              disabled={completing}
              aria-label={t("Close onboarding")}
              title={t("Skip onboarding")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Progress bar */}
        <div className="flex gap-1.5 px-6 pt-4">
          {ONBOARDING_STEPS.map((step, idx) => (
            <div
              key={step.id}
              className={`h-1 flex-1 rounded-full transition-colors ${
                idx <= stepIndex
                  ? "bg-amber-400"
                  : completedSteps.has(step.id)
                    ? "bg-amber-400/40"
                    : "bg-white/10"
              }`}
            />
          ))}
        </div>

        {/* Step content */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{renderStepContent()}</div>

        {completing ? (
          <p role="status" className="px-6 py-2 text-sm text-white/75">{t("Saving office setup…")}</p>
        ) : null}
        {completionError ? (
          <div className="space-y-2 border-t border-white/10 px-6 py-3">
            <p role="alert" className="text-sm text-rose-200">{tError(completionError)}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="ui-btn-secondary px-3 py-2 text-xs" onClick={onComplete}>{t("Retry saving setup")}</button>
              {onReturnToOffice ? (
                <button type="button" className="ui-btn-secondary px-3 py-2 text-xs" onClick={onReturnToOffice}>{t("Return to office")}</button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Footer navigation */}
        <div className="flex items-center justify-between border-t border-white/10 px-6 py-4">
          <div>
            {stepIndex > 0 ? (
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                onClick={goPrev}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t("Back")}
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-white/40">
              {stepIndex + 1} / {totalSteps}
            </span>
            {currentStep === "complete" ? (
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-[#1a1206] transition-colors hover:bg-amber-400"
                onClick={onComplete}
                disabled={completing}
              >
                {t("Enter Office")}
              </button>
            ) : (
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
                onClick={goNext}
                disabled={!canGoNext}
              >
                {currentStep === "connect" && !gatewayConnected
                  ? t("Connect first")
                  : t("Next")}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
