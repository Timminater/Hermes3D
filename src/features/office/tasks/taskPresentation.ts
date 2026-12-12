import { formatLocale, getLocale, type Locale } from "@/i18n";
import { formatCronPayload, formatCronSchedule, type CronJobSummary } from "@/lib/cron/types";

export function formatTaskBoardNumber(value: number): string {
  const locale = formatLocale();
  return locale ? value.toLocaleString(locale) : String(value);
}

export function formatPlaybookCardDescription(job: CronJobSummary, locale: Locale = getLocale()): string {
  return `${formatCronSchedule(job.schedule, locale)}\n${formatCronPayload(job.payload)}`;
}
