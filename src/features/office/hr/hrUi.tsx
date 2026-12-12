import type { ReactNode } from "react";
import { formatLocale } from "@/i18n";
import type { HrEmployee, HrSnapshot } from "./hrTypes";

export const hrSurface = "min-w-0 rounded-xl border border-white/10 bg-[#101b20] p-3 sm:p-4";
export const hrInput = "min-h-10 w-full min-w-0 rounded-lg border border-white/15 bg-[#0b1419] px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-emerald-300/70 focus:ring-2 focus:ring-emerald-300/25";
export const hrButton = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-emerald-300/40 hover:bg-emerald-300/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:opacity-45";
export const hrPrimary = `${hrButton} border-emerald-300/35 bg-emerald-300/15 font-semibold text-emerald-50`;
export const hrDanger = `${hrButton} border-rose-300/35 text-rose-100 hover:border-rose-300/50 hover:bg-rose-300/10`;
export const hrMuted = "text-xs leading-relaxed text-slate-300";
export const hrGrid = "grid min-w-0 gap-3 @sm:grid-cols-2";

export function HrField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-200">{label}{children}</label>;
}

export function HrSection({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section aria-label={title} className={`${hrSurface} grid gap-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-semibold text-slate-50">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function HrBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "waiting" | "bad" }) {
  const color = { neutral: "border-white/10 bg-white/5 text-slate-200", good: "border-emerald-300/25 bg-emerald-300/10 text-emerald-100",
    waiting: "border-amber-300/25 bg-amber-300/10 text-amber-100", bad: "border-rose-300/25 bg-rose-300/10 text-rose-100" }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-5 ${color}`}>{children}</span>;
}

export function HrFacts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return <dl className="grid min-w-0 grid-cols-2 gap-3 @md:grid-cols-3">
    {items.map(({ label, value }) => <div key={label} className="min-w-0">
      <dt className="text-[11px] text-slate-400">{label}</dt>
      <dd className="break-words text-xs font-medium text-slate-100">{value}</dd>
    </div>)}
  </dl>;
}

export const hrDate = (at: number | null) => at === null ? "—" : new Date(at).toLocaleDateString(formatLocale());
export const hrDateTime = (at: number) => new Date(at).toLocaleString(formatLocale());
export function hrNumber(value: number) {
  const locale = formatLocale();
  return locale ? value.toLocaleString(locale) : String(value);
}
export const hrMatch = (value: string) => value.normalize("NFKC").trim().toLowerCase();
export const hrName = (employee: HrEmployee) => employee.name || employee.agentId;
export const isProtectedEmployee = (employee: HrEmployee) => employee.protected || employee.agentId === "hermes" || employee.agentId === "hr-manager";
export const uniqueNames = (names: string[]) => [...new Map(names.filter(Boolean).map((name) => [hrMatch(name), name])).values()]
  .sort((left, right) => left.localeCompare(right));

export function staffingUsage(snapshot: HrSnapshot, department: string, project: string) {
  const deptKey = hrMatch(department);
  const projectKey = hrMatch(project);
  const limits = snapshot.policy.departments.find(({ department: name }) => hrMatch(name) === deptKey);
  const projectLimits = snapshot.policy.projects.find(({ project: name }) => hrMatch(name) === projectKey);
  const current = snapshot.employees.filter((employee) => employee.status !== "archived");
  const departmentStaff = current.filter((employee) => hrMatch(employee.department) === deptKey);
  const projectStaff = current.filter((employee) => hrMatch(employee.project) === projectKey);
  return {
    limits,
    projectLimits,
    departmentStaff,
    departmentCredits: departmentStaff.reduce((sum, employee) => sum + employee.cost, 0),
    projectCredits: projectStaff.reduce((sum, employee) => sum + employee.cost, 0),
  };
}
