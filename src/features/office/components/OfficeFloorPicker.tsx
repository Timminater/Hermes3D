"use client";

import { MoveVertical, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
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
      <span className="min-w-0 flex-1 truncate pr-1">{name}</span>
      {count !== undefined ? (
        <span className="shrink-0 pr-1 text-xs tabular-nums text-cyan-100/70">{count}</span>
      ) : null}
    </button>
  );
}

type FloorPickerProps = {
  floors: readonly DepartmentFloorView[];
  value: string;
  onChange: (id: string) => void;
};

function FloorChoices({ floors, value, onChange }: FloorPickerProps) {
  return (
    <>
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
    </>
  );
}

export function OfficeFloorPicker(props: FloorPickerProps) {
  return (
    <nav aria-label={t("Office floor")}
      className="absolute left-3 top-1/2 z-20 hidden max-h-[60dvh] w-52 -translate-y-1/2 flex-col gap-1.5 rounded-xl border border-cyan-300/30 bg-slate-950/95 p-1.5 shadow-lg min-[1100px]:flex">
      <div className="flex shrink-0 items-center gap-2 px-1.5 py-1 text-xs font-semibold text-cyan-200">
        <MoveVertical aria-hidden="true" size={15} />
        {t("Office floor")}
      </div>
      <FloorChoices {...props} />
    </nav>
  );
}

export function OfficeFloorMenu(props: FloorPickerProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1100px)");
    const closeOnDesktop = () => {
      if (desktop.matches) dialogRef.current?.close();
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  return (
    <>
      <button
        type="button"
        aria-label={t("Open floor menu")}
        title={t("Open floor menu")}
        aria-haspopup="dialog"
        aria-controls={id}
        aria-expanded={open}
        className="inline-flex size-10 shrink-0 touch-manipulation items-center justify-center rounded-lg border border-cyan-300/30 bg-slate-950/95 text-cyan-200 focus-visible:outline-2 focus-visible:outline-cyan-200 min-[1100px]:hidden"
        onClick={() => {
          const dialog = dialogRef.current;
          if (!dialog || dialog.open) return;
          dialog.showModal();
          setOpen(true);
          dialog.querySelector<HTMLButtonElement>('[aria-current="location"]')?.focus();
        }}
      >
        <MoveVertical aria-hidden="true" size={18} />
      </button>
      <dialog id={id} ref={dialogRef} aria-labelledby={`${id}-heading`}
        className="fixed inset-x-0 top-[max(3.75rem,env(safe-area-inset-top))] bottom-auto mx-auto my-0 w-[calc(100%-1.5rem)] max-w-sm overflow-hidden rounded-xl border border-cyan-300/30 bg-slate-950 p-0 text-cyan-50 shadow-xl backdrop:bg-black/50"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="flex max-h-[min(70dvh,34rem)] flex-col gap-1.5 p-2.5">
          <div className="flex shrink-0 items-center justify-between gap-2 px-1">
            <h2 id={`${id}-heading`} className="text-sm font-semibold text-cyan-100">{t("Office floor")}</h2>
            <button type="button" aria-label={t("Close floor menu")}
              className="flex size-10 items-center justify-center rounded-md text-cyan-100 hover:bg-cyan-300/15 focus-visible:outline-2 focus-visible:outline-cyan-200"
              onClick={() => dialogRef.current?.close()}>
              <X aria-hidden="true" size={18} />
            </button>
          </div>
          <FloorChoices {...props} onChange={(floorId) => {
            dialogRef.current?.close();
            props.onChange(floorId);
          }} />
        </div>
      </dialog>
    </>
  );
}
