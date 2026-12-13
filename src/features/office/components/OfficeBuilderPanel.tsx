"use client";

import { formatLocale, t } from "@/i18n";
import Link from "next/link";
import { useMemo, useState } from "react";

import { OfficePhaserCanvas } from "@/features/office/components/OfficePhaserCanvas";
import { useOfficeBuilderStore } from "@/features/office/state/useOfficeBuilderStore";
import type { OfficeMap } from "@/lib/office/schema";

type OfficeBuilderPanelProps = {
  initialMap: OfficeMap;
  initialVersionId?: string;
  workspaceId: string;
  officeId: string;
};

const nextId = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2, 8)}_${Date.now().toString(36)}`;

export function OfficeBuilderPanel({ initialMap, initialVersionId, workspaceId, officeId }: OfficeBuilderPanelProps) {
  const store = useOfficeBuilderStore(initialMap);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [message, setMessage] = useState<string>("");
  const [saved, setSaved] = useState({ map: store.map, versionId: initialVersionId });
  const [busy, setBusy] = useState(false);
  const [showDebug, setShowDebug] = useState(true);
  const [lightingEnabled, setLightingEnabled] = useState(true);
  const [ambienceEnabled, setAmbienceEnabled] = useState(true);
  const [thoughtEnabled, setThoughtEnabled] = useState(true);

  const saveVersion = async () => {
    const versionId = nextId("v");
    const map = store.map;
    setBusy(true);
    try {
      const response = await fetch("/api/office", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "saveVersion",
          workspaceId,
          officeId,
          versionId,
          createdBy: "studio",
          notes: "builder save",
          map: { ...map, officeVersionId: versionId },
        }),
      });
      if (!response.ok) throw new Error();
      setSaved({ map, versionId });
      setMessage(t("saved {version}", { version: versionId }));
    } catch {
      setMessage(t("save failed"));
    } finally {
      setBusy(false);
    }
  };

  const publishSaved = async () => {
    if (!saved.versionId || saved.map !== store.map) return;
    setBusy(true);
    try {
      const response = await fetch("/api/office/publish", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          officeId,
          officeVersionId: saved.versionId,
          publishedBy: "studio",
        }),
      });
      if (!response.ok) throw new Error();
      setMessage(t("published"));
    } catch {
      setMessage(t("publish failed"));
    } finally {
      setBusy(false);
    }
  };

  const locale = formatLocale();
  const debug = useMemo(
    () => ({
      showZones: showDebug,
      showAnchors: showDebug,
      showEmitterBounds: showDebug,
      showLightBounds: showDebug,
      showMetrics: true,
    }),
    [showDebug]
  );

  return (
    <div className="flex h-full w-full flex-col gap-3 md:flex-row">
      <aside className="ui-panel max-h-[42%] shrink-0 overflow-y-auto p-3 md:max-h-none md:w-72">
        <Link href="/office" className="mb-2 inline-block text-xs underline">{t("Open live office")}</Link>
        <p className="mb-3 text-xs text-muted-foreground">{t("This editor publishes a Phaser map. Use Edit office in the live 3D office to move its furniture and desks.")}</p>
        <div className="font-mono text-[11px] text-muted-foreground">{t("builder controls")}</div>
        <div className="mt-3 flex flex-col gap-2">
          <button type="button" className="ui-btn-secondary px-2 py-1 text-left text-xs" disabled={!store.canUndo} onClick={store.undo}>
            {t("undo")}
          </button>
          <button type="button" className="ui-btn-secondary px-2 py-1 text-left text-xs" disabled={!store.canRedo} onClick={store.redo}>
            {t("redo")}
          </button>
          <button
            type="button"
            className="ui-btn-secondary px-2 py-1 text-left text-xs"
            onClick={() => store.rotateSelected(90)}
          >
            {t("rotate selected")}
          </button>
          <button
            type="button"
            className="ui-btn-secondary px-2 py-1 text-left text-xs"
            onClick={() => store.flipSelected("x")}
          >
            {t("flip selected x")}
          </button>
          <button
            type="button"
            className="ui-btn-secondary px-2 py-1 text-left text-xs"
            onClick={() => store.flipSelected("y")}
          >
            {t("flip selected y")}
          </button>
          <button
            type="button"
            className="ui-btn-secondary px-2 py-1 text-left text-xs"
            onClick={() =>
              store.addLight({
                id: nextId("light"),
                preset: "ceiling_lamp",
                animationPreset: "soft_flicker",
                x: 220,
                y: 180,
                radius: 120,
                baseIntensity: 0.45,
                enabled: true,
              })
            }
          >
            {t("add light")}
          </button>
          <button
            type="button"
            className="ui-btn-secondary px-2 py-1 text-left text-xs"
            onClick={() =>
              store.addEmitter({
                id: nextId("emitter"),
                preset: "coffee_steam",
                zoneId: store.map.zones[0]?.id ?? "",
                enabled: true,
                maxParticles: 12,
                spawnRate: 0.15,
              })
            }
          >
            {t("add emitter")}
          </button>
          <button
            type="button"
            className="ui-btn-secondary px-2 py-1 text-left text-xs"
            onClick={() =>
              store.addInteractionPoint({
                id: nextId("interaction"),
                kind: "tv_watch",
                x: 260,
                y: 220,
                tags: [],
              })
            }
          >
            {t("add interaction point")}
          </button>
          <button type="button" className="ui-btn-primary px-2 py-1 text-left text-xs" disabled={busy} onClick={saveVersion}>
            {t("save version")}
          </button>
          <button type="button" className="ui-btn-primary px-2 py-1 text-left text-xs" disabled={busy || !saved.versionId || saved.map !== store.map} onClick={publishSaved}>
            {t("Publish saved map")}
          </button>
        </div>
        <div className="mt-4 border-t border-border/50 pt-3">
          <div className="font-mono text-[11px] text-muted-foreground">{t("simulation toggles")}</div>
          <div className="mt-2 flex flex-col gap-2 text-xs">
            <label className="flex items-center justify-between">
              <span>{t("debug")}</span>
              <input type="checkbox" checked={showDebug} onChange={(event) => setShowDebug(event.target.checked)} />
            </label>
            <label className="flex items-center justify-between">
              <span>{t("lighting")}</span>
              <input
                type="checkbox"
                checked={lightingEnabled}
                onChange={(event) => setLightingEnabled(event.target.checked)}
              />
            </label>
            <label className="flex items-center justify-between">
              <span>{t("ambience")}</span>
              <input
                type="checkbox"
                checked={ambienceEnabled}
                onChange={(event) => setAmbienceEnabled(event.target.checked)}
              />
            </label>
            <label className="flex items-center justify-between">
              <span>{t("thought bubbles")}</span>
              <input
                type="checkbox"
                checked={thoughtEnabled}
                onChange={(event) => setThoughtEnabled(event.target.checked)}
              />
            </label>
          </div>
        </div>
        <div className="mt-4 text-xs text-muted-foreground">
          {t("selected {count}", { count: locale ? selectedIds.length.toLocaleString(locale) : selectedIds.length })}
        </div>
        {message ? <div role="status" className="mt-2 text-xs text-muted-foreground">{message}</div> : null}
      </aside>
      <div className="ui-panel min-h-0 min-w-0 flex-1 overflow-hidden p-2">
        <OfficePhaserCanvas
          mode="builder"
          map={store.map}
          presence={[]}
          debug={debug}
          runtime={{
            enableLighting: lightingEnabled,
            enableAmbience: ambienceEnabled,
            enableThoughtBubbles: thoughtEnabled,
          }}
          onObjectMoved={(id, x, y) => {
            store.moveObject(id, x, y);
          }}
          onSelectionChange={(ids) => {
            store.select(ids);
            setSelectedIds(ids);
          }}
        />
      </div>
    </div>
  );
}
