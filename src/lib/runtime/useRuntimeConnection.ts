"use client";

import { useMemo } from "react";

import { type GatewayConnectionState, useGatewayConnection } from "@/lib/gateway/GatewayClient";
import { createRuntimeProvider } from "@/lib/runtime/createRuntimeProvider";
import {
  hasRuntimeCapability,
  type RuntimeCapability,
  type RuntimeProvider,
} from "@/lib/runtime/types";
import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";

export type RuntimeConnectionState = GatewayConnectionState & {
  provider: RuntimeProvider;
  providerId: RuntimeProvider["id"];
  providerLabel: string;
  providerMetadata: RuntimeProvider["metadata"];
  capabilities: ReadonlySet<RuntimeCapability>;
  supportsCapability: (capability: RuntimeCapability) => boolean;
};

export const useRuntimeConnection = (
  settingsCoordinator: StudioSettingsCoordinator,
  options?: { readOnly?: boolean },
): RuntimeConnectionState => {
  const gateway = useGatewayConnection(settingsCoordinator, options);
  const provider = useMemo(
    () => createRuntimeProvider(gateway.activeAdapterType, gateway.client, gateway.gatewayUrl),
    [gateway.activeAdapterType, gateway.client, gateway.gatewayUrl]
  );
  const capabilities = useMemo(() => {
    const hello = gateway.status === "connected" ? gateway.client.getLastHello?.() : null;
    const standalone = gateway.activeAdapterType === "hermes" && hello?.adapterType === "hermes";
    if (!standalone && gateway.activeAdapterType !== "hermes-agent") return provider.capabilities;
    const methods = hello?.features?.methods ?? [];
    const required: Partial<Record<RuntimeCapability, string[]>> = standalone ? {
      skills: ["skills.status", "skills.update"], cron: ["cron.list", "cron.run"],
      files: ["agents.files.get", "agents.files.set"], config: ["config.get", "config.patch"],
      approvals: ["exec.approval.resolve"],
    } : {
      skills: ["skills.status"], cron: ["cron.list"], files: ["agents.files.get"],
    };
    return new Set([...provider.capabilities].filter((capability) => {
      return required[capability]?.every((method) => methods.includes(method)) ?? true;
    }));
  }, [gateway.activeAdapterType, gateway.client, gateway.status, provider.capabilities]);

  return {
    ...gateway,
    provider,
    providerId: provider.id,
    providerLabel: provider.label,
    providerMetadata: provider.metadata,
    capabilities,
    supportsCapability: (capability) => hasRuntimeCapability(capabilities, capability),
  };
};
