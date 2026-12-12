"use client";

import { LanguageSelect } from "@/i18n/LanguageSelect";
import { t } from "@/i18n";
import { useState } from "react";
import { OFFICE_THEME_OPTIONS, useOfficeTheme } from "@/features/office/hooks/useOfficeTheme";
import { OFFICE_LAYOUT_OPTIONS, type OfficeLayout } from "@/features/retro-office/core/courtyardLayout";
import { OfficeAudioSettings, type OfficeAudioSettingsProps } from "./OfficeAudioSettings";
import { DEFAULT_OFFICE_TITLE, type StudioGatewayAdapterType } from "@/lib/studio/settings";
import {
  GRAPHICS_QUALITY_OPTIONS,
  type GraphicsQuality,
} from "@/features/retro-office/core/graphicsQuality";
import {
  OFFICE_RENDER_MODE_OPTIONS,
  type OfficeRenderMode,
} from "@/features/office/renderMode";

type SettingsPanelProps = {
  gatewayStatus?: string;
  gatewayUrl?: string;
  gatewayToken?: string;
  selectedAdapterType?: StudioGatewayAdapterType;
  activeAdapterType?: StudioGatewayAdapterType;
  onGatewayDisconnect?: () => void;
  onGatewayConnect?: () => void;
  onGatewayUrlChange?: (value: string) => void;
  onGatewayTokenChange?: (value: string) => void;
  onGatewayAdapterTypeChange?: (value: StudioGatewayAdapterType) => void;
  onOpenOnboarding?: () => void;
  officeTitle: string;
  officeTitleLoaded: boolean;
  onOfficeTitleChange: (title: string) => void;
  remoteOfficeEnabled: boolean;
  remoteOfficeSourceKind: "presence_endpoint" | "hermes_gateway";
  remoteOfficeLabel: string;
  remoteOfficePresenceUrl: string;
  remoteOfficeGatewayUrl: string;
  remoteOfficeTokenConfigured: boolean;
  onRemoteOfficeEnabledChange: (enabled: boolean) => void;
  onRemoteOfficeSourceKindChange: (kind: "presence_endpoint" | "hermes_gateway") => void;
  onRemoteOfficeLabelChange: (label: string) => void;
  onRemoteOfficePresenceUrlChange: (url: string) => void;
  onRemoteOfficeGatewayUrlChange: (url: string) => void;
  onRemoteOfficeTokenChange: (token: string) => void;
  audioSettings?: OfficeAudioSettingsProps;
  reducedMotion?: boolean;
  onReducedMotionChange?: (reduced: boolean) => void;
  graphicsQuality?: GraphicsQuality;
  onGraphicsQualityChange?: (quality: GraphicsQuality) => void;
  renderMode?: OfficeRenderMode;
  onRenderModeChange?: (mode: OfficeRenderMode) => void;
  officeLayout?: OfficeLayout;
  onOfficeLayoutChange?: (layout: OfficeLayout) => void;
  officeLayoutChangeDisabled?: boolean;
  speakerCamera?: boolean;
  onSpeakerCameraChange?: (enabled: boolean) => void;
};

export function SettingsPanel({
  gatewayStatus,
  gatewayUrl,
  gatewayToken,
  selectedAdapterType = "hermes",
  activeAdapterType = "hermes",
  onGatewayDisconnect,
  onGatewayConnect,
  onGatewayUrlChange,
  onGatewayTokenChange,
  onGatewayAdapterTypeChange,
  onOpenOnboarding,
  officeTitle,
  officeTitleLoaded,
  onOfficeTitleChange,
  remoteOfficeEnabled,
  remoteOfficeSourceKind,
  remoteOfficeLabel,
  remoteOfficePresenceUrl,
  remoteOfficeGatewayUrl,
  remoteOfficeTokenConfigured,
  onRemoteOfficeEnabledChange,
  onRemoteOfficeSourceKindChange,
  onRemoteOfficeLabelChange,
  onRemoteOfficePresenceUrlChange,
  onRemoteOfficeGatewayUrlChange,
  onRemoteOfficeTokenChange,
  audioSettings,
  reducedMotion,
  onReducedMotionChange,
  graphicsQuality,
  onGraphicsQualityChange,
  renderMode,
  onRenderModeChange,
  officeLayout,
  onOfficeLayoutChange,
  officeLayoutChangeDisabled,
  speakerCamera,
  onSpeakerCameraChange,
}: SettingsPanelProps) {
  const [officeTheme, setOfficeTheme] = useOfficeTheme();
  const normalizedGatewayUrl = gatewayUrl?.trim() ?? "";
  const normalizedGatewayToken = gatewayToken ?? "";
  const gatewayStateLabel = gatewayStatus
    ? gatewayStatus.charAt(0).toUpperCase() + gatewayStatus.slice(1)
    : "Unknown";
  const isGatewayConnected = gatewayStatus === "connected";
  const gatewayDisconnectDisabled = !isGatewayConnected;
  const gatewayConnectDisabled = gatewayStatus === "connecting" || normalizedGatewayUrl.length === 0;
  const tokenOptional =
    selectedAdapterType === "hermes" ||
    selectedAdapterType === "demo" ||
    selectedAdapterType === "local" ||
    selectedAdapterType === "hermes3d" ||
    selectedAdapterType === "custom";
  const [remoteOfficeTokenDraft, setRemoteOfficeTokenDraft] = useState("");

  return (
    <div className="px-4 py-4">
      <div className="mb-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3 text-white">
        <LanguageSelect />
        <p className="mt-1 text-[10px] text-white/75">{t("Changing the language reloads Studio.")}</p>
      </div>
      <div className="rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium text-white">{t("Studio title")}</div>
            <div className="mt-1 text-[10px] text-white/75">
              {t("Customize the banner shown at the top of the office.")}
            </div>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-cyan-200/70">
            {officeTitleLoaded ? t("Ready") : t("Loading")}
          </span>
        </div>
        <input
          type="text"
          value={officeTitle}
          maxLength={48}
          disabled={!officeTitleLoaded}
          onChange={(event) => onOfficeTitleChange(event.target.value)}
          placeholder={t(DEFAULT_OFFICE_TITLE)}
          className="mt-3 w-full rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30 disabled:cursor-not-allowed disabled:opacity-50"
        />
        <div className="mt-2 text-[10px] text-white/50">
          {t("Used in the office scene header.")}
        </div>
      </div>
      {onReducedMotionChange ? (
        <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3 text-xs text-white">
          {t("Reduce motion in the 3D office")}
          <input
            type="checkbox"
            checked={reducedMotion}
            onChange={(event) => onReducedMotionChange(event.target.checked)}
          />
        </label>
      ) : null}
      <div className="mt-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium text-white">{t("Gateway")}</div>
            <div className="mt-1 text-[10px] text-white/75">
              {t("Switch the active backend and update its saved endpoint details.")}
            </div>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-cyan-200/70">
            {t(gatewayStateLabel)}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              ["demo", "Demo"],
              ["hermes", "Hermes"],
              ["local", "Local"],
              ["hermes3d", "Hermes3D"],
              ["custom", "Custom"],
            ] as const
          ).map(([adapterType, label]) => {
            const selected = selectedAdapterType === adapterType;
            return (
              <button
                key={adapterType}
                type="button"
                onClick={() => onGatewayAdapterTypeChange?.(adapterType)}
                className={`rounded-md border px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.14em] transition-colors ${
                  selected
                    ? "border-cyan-400/35 bg-cyan-500/12 text-cyan-50"
                    : "border-cyan-500/10 bg-black/20 text-white/75 hover:border-cyan-400/25 hover:text-cyan-50"
                }`}
              >
                {t(label)}
              </button>
            );
          })}
        </div>
        <div className="mt-3 grid gap-3">
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
              {t("Upstream URL")}
            </div>
            <input
              type="text"
              value={gatewayUrl ?? ""}
              onChange={(event) => onGatewayUrlChange?.(event.target.value)}
              placeholder={
                selectedAdapterType === "custom" ||
                selectedAdapterType === "local"
                  ? "http://localhost:7770"
                  : selectedAdapterType === "hermes3d"
                    ? "http://localhost:3000/api/runtime/custom"
                  : "ws://localhost:18789"
              }
              className="w-full rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 font-mono text-[11px] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30"
            />
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
              {tokenOptional ? t("Upstream token (optional)") : t("Upstream token")}
            </div>
            <input
              type="password"
              value={normalizedGatewayToken}
              onChange={(event) => onGatewayTokenChange?.(event.target.value)}
              placeholder={tokenOptional ? t("optional token") : t("gateway token")}
              className="w-full rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30"
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px] text-white/60">
          <span className="font-mono">
            {t("Selected backend:")} {selectedAdapterType}
          </span>
          <span className="font-mono">
            {t("Active backend:")} {activeAdapterType}
          </span>
          <span>{t("Each backend keeps its own saved URL and token.")}</span>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="text-[10px] text-white/60">
            {t("Connect to apply the selected backend, or disconnect to return to the connection screen.")}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onGatewayConnect?.()}
              disabled={gatewayConnectDisabled}
              className="rounded-md border border-cyan-500/20 bg-cyan-500/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-cyan-50 transition-colors hover:border-cyan-400/40 hover:bg-cyan-500/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {gatewayStatus === "connecting" ? t("Connecting...") : t("Connect")}
            </button>
            <button
              type="button"
              onClick={() => onGatewayDisconnect?.()}
              disabled={gatewayDisconnectDisabled}
              className="rounded-md border border-rose-500/20 bg-rose-500/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-rose-100 transition-colors hover:border-rose-400/40 hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t("Disconnect gateway")}
            </button>
          </div>
        </div>
      </div>
      <div className="mt-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium text-white">{t("Remote office")}</div>
            <div className="mt-1 text-[10px] text-white/75">
              {t("Attach a second read-only office from either another Hermes3D or a remote Hermes gateway.")}
            </div>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-cyan-200/70">
            {remoteOfficeEnabled ? t("Enabled") : t("Disabled")}
          </span>
        </div>
        <div className="ui-settings-row mt-3 flex min-h-[72px] items-center justify-between gap-6 rounded-lg border border-cyan-500/10 bg-black/15 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-label={t("Remote office")}
              aria-checked={remoteOfficeEnabled}
              className={`ui-switch self-center ${remoteOfficeEnabled ? "ui-switch--on" : ""}`}
              onClick={() => onRemoteOfficeEnabledChange(!remoteOfficeEnabled)}
            >
              <span className="ui-switch-thumb" />
            </button>
            <div className="flex flex-col">
              <span className="text-[11px] font-medium text-white">{t("Show second office")}</span>
              <span className="text-[10px] text-white/80">
                {t("Remote agents stay visible but non-interactive.")}
              </span>
            </div>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-cyan-200/70">
            {remoteOfficeTokenConfigured ? t("Token set") : t("No token")}
          </span>
        </div>
        <div className="mt-3 grid gap-3">
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
              {t("Source type")}
            </div>
            <select
              value={remoteOfficeSourceKind}
              onChange={(event) =>
                onRemoteOfficeSourceKindChange(
                  event.target.value as "presence_endpoint" | "hermes_gateway"
                )
              }
              className="w-full rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] text-cyan-100 outline-none transition-colors focus:border-cyan-400/30"
            >
              <option value="presence_endpoint">{t("Remote Hermes3D presence endpoint")}</option>
              <option value="hermes_gateway">{t("Remote Hermes gateway")}</option>
            </select>
            <div className="mt-1 text-[10px] text-white/50">
              {t("Use a presence endpoint when the other machine runs Hermes3D. Use gateway mode when the other machine only runs Hermes.")}
            </div>
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
              {t("Label")}
            </div>
            <input
              type="text"
              value={remoteOfficeLabel}
              maxLength={48}
              onChange={(event) => onRemoteOfficeLabelChange(event.target.value)}
              placeholder={t("Remote Office")}
              className="w-full rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] uppercase tracking-[0.14em] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30"
            />
          </div>
          {remoteOfficeSourceKind === "presence_endpoint" ? (
            <>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
                  {t("Presence URL")}
                </div>
                <input
                  type="url"
                  value={remoteOfficePresenceUrl}
                  onChange={(event) => onRemoteOfficePresenceUrlChange(event.target.value)}
                  placeholder="https://other-office.example.com/api/office/presence"
                  className="w-full rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30"
                />
                <div className="mt-1 text-[10px] text-white/50">
                  {t("Studio polls this endpoint server-side when the other machine is also running Hermes3D.")}
                </div>
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
                  {t("Optional token")}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={remoteOfficeTokenDraft}
                    onChange={(event) => setRemoteOfficeTokenDraft(event.target.value)}
                    placeholder={remoteOfficeTokenConfigured ? t("Token configured. Enter a new one to replace it.") : t("Enter token")}
                    className="min-w-0 flex-1 rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onRemoteOfficeTokenChange(remoteOfficeTokenDraft);
                      setRemoteOfficeTokenDraft("");
                    }}
                    className="rounded-md border border-cyan-500/20 bg-cyan-500/10 px-3 py-2 text-[10px] font-medium uppercase tracking-[0.14em] text-cyan-100 transition-colors hover:border-cyan-400/40 hover:bg-cyan-500/15"
                  >
                    {t("Save")}
                  </button>
                  {remoteOfficeTokenConfigured ? (
                    <button
                      type="button"
                      onClick={() => {
                        onRemoteOfficeTokenChange("");
                        setRemoteOfficeTokenDraft("");
                      }}
                      className="rounded-md border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-[10px] font-medium uppercase tracking-[0.14em] text-rose-100 transition-colors hover:border-rose-400/40 hover:bg-rose-500/15"
                    >
                      {t("Clear")}
                    </button>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
                  {t("Gateway URL")}
                </div>
                <input
                  type="text"
                  value={remoteOfficeGatewayUrl}
                  onChange={(event) => onRemoteOfficeGatewayUrlChange(event.target.value)}
                  placeholder="wss://remote-gateway.example.com"
                  className="w-full rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30"
                />
                <div className="mt-1 text-[10px] text-white/50">
                  {t("Hermes3D connects from the browser directly to the remote Hermes gateway and derives a read-only presence snapshot.")}
                </div>
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-cyan-100/65">
                  {t("Shared gateway token")}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={remoteOfficeTokenDraft}
                    onChange={(event) => setRemoteOfficeTokenDraft(event.target.value)}
                    placeholder={remoteOfficeTokenConfigured ? t("Token configured. Enter a new one to replace it.") : t("Enter token")}
                    className="min-w-0 flex-1 rounded-md border border-cyan-500/10 bg-black/25 px-3 py-2 text-[11px] text-cyan-100 outline-none transition-colors placeholder:text-cyan-100/30 focus:border-cyan-400/30"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onRemoteOfficeTokenChange(remoteOfficeTokenDraft);
                      setRemoteOfficeTokenDraft("");
                    }}
                    className="rounded-md border border-cyan-500/20 bg-cyan-500/10 px-3 py-2 text-[10px] font-medium uppercase tracking-[0.14em] text-cyan-100 transition-colors hover:border-cyan-400/40 hover:bg-cyan-500/15"
                  >
                    {t("Save")}
                  </button>
                  {remoteOfficeTokenConfigured ? (
                    <button
                      type="button"
                      onClick={() => {
                        onRemoteOfficeTokenChange("");
                        setRemoteOfficeTokenDraft("");
                      }}
                      className="rounded-md border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-[10px] font-medium uppercase tracking-[0.14em] text-rose-100 transition-colors hover:border-rose-400/40 hover:bg-rose-500/15"
                    >
                      {t("Clear")}
                    </button>
                  ) : null}
                </div>
                <div className="mt-1 text-[10px] text-white/50">
                  {t("Optional. Browser-based remote presence and messaging can work without it when the remote gateway already allows your Control UI origin.")}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="mt-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium text-white">{t("Onboarding")}</div>
            <div className="mt-1 text-[10px] text-white/75">
              {t("Re-open the onboarding wizard to test the new-user flow.")}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenOnboarding?.()}
            className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-emerald-100 transition-colors hover:border-emerald-400/40 hover:bg-emerald-500/15"
          >
            {t("Launch wizard")}
          </button>
        </div>
      </div>
      {renderMode && onRenderModeChange ? (
        <div className="mt-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
          <div className="text-[11px] font-medium text-white">{t("Office renderer")}</div>
          <div className="mt-1 text-[10px] text-white/75">
            {t("Pick the immersive 3D office or the lightweight 2D pixel office.")}
          </div>
          <div className="mt-3 grid gap-2">
            {OFFICE_RENDER_MODE_OPTIONS.map((option) => {
              const selected = option.id === renderMode;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onRenderModeChange(option.id)}
                  className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                    selected
                      ? "border-cyan-400/40 bg-cyan-500/12 text-white"
                      : "border-cyan-500/10 bg-black/15 text-white/80 hover:border-cyan-400/20 hover:bg-cyan-500/6"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium">{t(option.label)}</span>
                    {selected ? (
                      <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[9px] uppercase tracking-[0.14em] text-cyan-100">
                        {t("Active")}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 text-[10px] text-white/65">{t(option.description)}</div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {officeLayout && onOfficeLayoutChange ? (
        <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3 text-xs text-white">
          {renderMode === "2d" ? t("2D office layout") : t("3D office layout")}
          <select
            className="min-w-0 max-w-[60%] rounded-md border border-cyan-500/20 bg-slate-950 px-2 py-1 text-cyan-100 disabled:opacity-50"
            value={officeLayout}
            disabled={officeLayoutChangeDisabled}
            onChange={(event) => {
              const option = OFFICE_LAYOUT_OPTIONS.find(({ id }) => id === event.target.value);
              if (option) onOfficeLayoutChange(option.id);
            }}
          >
            {OFFICE_LAYOUT_OPTIONS.filter(({ id }) => renderMode !== "2d" || id !== "courtyard").map(({ id, label }) => (
              <option key={id} value={id}>{t(label)}</option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3 text-xs text-white">
        {t("3D office theme")}
        <select
          className="rounded-md border border-cyan-500/20 bg-slate-950 px-2 py-1 text-cyan-100"
          value={officeTheme}
          onChange={(event) => {
            const option = OFFICE_THEME_OPTIONS.find(({ id }) => id === event.target.value);
            if (option) setOfficeTheme(option.id);
          }}
        >
          {OFFICE_THEME_OPTIONS.map(({ id, label }) => (
            <option key={id} value={id}>{t(label)}</option>
          ))}
        </select>
      </label>
      {onSpeakerCameraChange ? (
        <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3 text-xs text-white">
          <span>
            {t("Follow speaking agents")}
            <span className="mt-1 block text-[10px] text-white/75">{t("Return to the previous view four seconds after a reply.")}</span>
          </span>
          <input
            type="checkbox"
            className="accent-cyan-400"
            checked={speakerCamera ?? false}
            onChange={(event) => onSpeakerCameraChange(event.target.checked)}
          />
        </label>
      ) : null}
      {graphicsQuality && onGraphicsQualityChange ? (
        <div className="mt-3 rounded-lg border border-cyan-500/10 bg-black/20 px-4 py-3">
          <div className="text-[11px] font-medium text-white">{t("Graphics quality")}</div>
          <div className="mt-1 text-[10px] text-white/75">
            {t("Balance visual fidelity against performance in the 3D office.")}
          </div>
          <div className="mt-3 grid gap-2">
            {GRAPHICS_QUALITY_OPTIONS.map((option) => {
              const selected = option.id === graphicsQuality;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onGraphicsQualityChange(option.id)}
                  className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                    selected
                      ? "border-cyan-400/40 bg-cyan-500/12 text-white"
                      : "border-cyan-500/10 bg-black/15 text-white/80 hover:border-cyan-400/20 hover:bg-cyan-500/6"
                  }`}
                >
                  <div className="text-[11px] font-medium">{t(option.label)}</div>
                  <div className="mt-1 text-[10px] text-white/65">
                    {t(option.description)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {audioSettings ? <OfficeAudioSettings {...audioSettings} /> : null}
    </div>
  );
}
