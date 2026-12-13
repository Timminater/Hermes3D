"use client";

import { Layers3 } from "lucide-react";
import { t } from "@/i18n";
import { GROUND_FLOOR_ID, type DepartmentFloorView } from "@/features/office/organization/departmentFloorViews";

export function OfficeFloorPicker({ floors, value, onChange }: {
  floors: readonly DepartmentFloorView[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-9 z-20 flex justify-center px-4 sm:bottom-4">
      <label className="pointer-events-auto flex max-w-full items-center gap-2 rounded-lg border border-cyan-400/30 bg-slate-950/95 px-2.5 py-2 text-sm text-cyan-50 shadow-lg">
        <Layers3 aria-hidden="true" size={16} className="shrink-0 text-cyan-300" />
        <span className="sr-only">{t("Office floor")}</span>
        <select
          className="h-8 min-w-0 max-w-[min(60vw,20rem)] truncate rounded bg-slate-950 px-1 text-sm font-medium outline-cyan-300"
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
        >
          <option value={GROUND_FLOOR_ID}>{t("0 · Ground floor")}</option>
          {floors.map((floor) => (
            <option key={floor.id} value={floor.id}>
              {t("{number} · {department} ({count})", { number: floor.number, department: floor.name, count: floor.agents.length })}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
