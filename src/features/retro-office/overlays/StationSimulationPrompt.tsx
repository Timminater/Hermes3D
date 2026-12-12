import { t } from "@/i18n";
export function StationSimulationPrompt({ kind, onStart }: { kind: "phone" | "sms"; onStart: () => void }) {
  return (
    <section className="flex h-full flex-col items-center justify-center gap-4 bg-[#081322] p-5 text-center text-sky-50">
      <h2 className="text-lg font-semibold">{kind === "phone" ? t("Phone booth simulation") : t("Messaging booth simulation")}</h2>
      <p className="max-w-sm text-sm text-sky-100/70">{kind === "phone" ? t("Practice a call using a sample contact.") : t("Practice composing a text using a sample contact.")}</p>
      <button type="button" className="ui-btn-primary px-4 py-2 text-sm" onClick={onStart}>{t("Start simulation")}</button>
    </section>
  );
}
