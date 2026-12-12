"use client";

import { t, tError } from "@/i18n";

import { useId } from "react";
import { OFFICE_STATIONS, type OfficeRoomAudioPreference, type OfficeStation } from "@/lib/office/stations";

export function StationsPanel({ onOpen, is3d, error, audio, onAudioChange }: {
  onOpen: (station: OfficeStation) => void;
  is3d: boolean;
  error: string | null;
  audio: OfficeRoomAudioPreference;
  onAudioChange: (patch: Partial<OfficeRoomAudioPreference>) => void;
}) {
  const volumeId = useId();
  return (
    <div className="space-y-4 p-3">
      {error ? <p role="alert" className="text-xs text-amber-200">{tError(error)}</p> : null}
      {!is3d ? <p className="text-xs text-white/70">{t("Workstations open in 3D.")}</p> : null}
      <ul className="space-y-2">
        {OFFICE_STATIONS.map(({ id, label, detail }) => (
          <li key={id}>
            <button type="button" className="ui-settings-row w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-left hover:bg-white/10" onClick={() => onOpen(id)}>
              <span className="block text-sm font-medium text-white">{is3d ? t(label) : t("Open {station} in 3D", { station: t(label) })}</span>
              <span className="block text-xs text-white/65">{t(detail)}</span>
            </button>
          </li>
        ))}
      </ul>
      <section aria-label={t("Room audio")} className="space-y-3 rounded-lg border border-white/10 px-3 py-3">
        <label className="flex items-center justify-between gap-3 text-sm text-white">
          {t("Room sound effects")}
          <input type="checkbox" role="switch" checked={audio.enabled}
            onChange={(event) => onAudioChange({ enabled: event.target.checked })}
            className="accent-cyan-400" />
        </label>
        <label htmlFor={volumeId} className="flex justify-between gap-3 text-xs text-white/70">
          {t("Room volume")}{" "}<span aria-hidden>{Math.round(audio.volume * 100)}%</span>
        </label>
        <input id={volumeId} type="range" min="0" max="100" value={Math.round(audio.volume * 100)}
          onChange={(event) => onAudioChange({ volume: Number(event.target.value) / 100 })}
          className="w-full accent-cyan-400" />
      </section>
    </div>
  );
}
