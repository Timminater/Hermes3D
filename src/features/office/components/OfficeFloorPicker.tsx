"use client";

import { MoveVertical } from "lucide-react";
import { t } from "@/i18n";
import { GROUND_FLOOR_ID, type DepartmentFloorView } from "@/features/office/organization/departmentFloorViews";

type FloorButtonProps = {
  number: number;
  name: string;
  label: string;
  count?: number;
  current: boolean;
  onSelect: () => void;
};

function FloorButton({ number, name, label, count, current, onSelect }: FloorButtonProps) {
  return (
    <button
      type="button"
      aria-current={current ? "location" : undefined}
      aria-label={label}
      title={label}
      onClick={onSelect}
      className={`flex min-h-11 w-full shrink-0 items-center gap-2 rounded-md border p-1 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 ${
        current
          ? "border-cyan-300/70 bg-cyan-300/20 font-semibold text-cyan-50"
          : "border-white/10 bg-white/5 text-slate-200 hover:border-cyan-200/50 hover:bg-white/10"
      }`}
    >
      <span className="flex min-w-8 justify-center px-0.5 font-mono tabular-nums">{number}</span>
      <span className="hidden min-w-0 flex-1 truncate pr-1 min-[1100px]:block">{name}</span>
      {count !== undefined ? (
        <span className="hidden shrink-0 pr-1 text-xs tabular-nums text-cyan-100/70 min-[1100px]:block">{count}</span>
      ) : null}
    </button>
  );
}

export function OfficeFloorPicker({ floors, value, onChange }: {
  floors: readonly DepartmentFloorView[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <nav
      aria-label={t("Office floor")}
      className="absolute left-2 top-1/2 z-20 flex max-h-[60dvh] w-[4.25rem] -translate-y-1/2 flex-col gap-1.5 rounded-xl border border-cyan-300/30 bg-slate-950/95 p-1.5 shadow-lg min-[1100px]:left-3 min-[1100px]:w-52"
    >
      <div className="flex shrink-0 items-center justify-center gap-2 px-1.5 py-1 text-cyan-200 min-[1100px]:justify-start">
        <MoveVertical aria-hidden="true" size={15} className="shrink-0" />
        <span className="hidden text-xs font-semibold min-[1100px]:inline">{t("Office floor")}</span>
      </div>
      <FloorButton number={0} name={t("Ground floor")} label={t("0 · Ground floor")}
        current={value === GROUND_FLOOR_ID} onSelect={() => onChange(GROUND_FLOOR_ID)} />
      {floors.length ? (
        <div className="flex min-h-0 flex-col gap-1.5 overflow-x-hidden overflow-y-auto overscroll-contain p-0.5 [scrollbar-width:thin]">
          {floors.map((floor) => (
            <FloorButton key={floor.id} number={floor.number} name={floor.name} count={floor.agents.length}
              label={t("{number} · {department} ({count})", { number: floor.number, department: floor.name, count: floor.agents.length })}
              current={value === floor.id} onSelect={() => onChange(floor.id)} />
          ))}
        </div>
      ) : null}
    </nav>
  );
}
