"use client";

import { t } from "@/i18n";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import {
  readGatewayAgentFile,
  writeGatewayAgentFile,
} from "@/lib/gateway/agentFiles";
import {
  AGENT_FILE_NAMES,
  type AgentFileName,
  createAgentFilesState,
  isAgentFileName,
} from "@/lib/agents/agentFiles";

type AgentFilesState = ReturnType<typeof createAgentFilesState>;

export type UseAgentFilesEditorResult = {
  agentFiles: AgentFilesState;
  agentFilesLoading: boolean;
  agentFilesSaving: boolean;
  agentFilesDirty: boolean;
  agentFilesError: string | null;
  agentFileErrors: Partial<Record<AgentFileName, string>>;
  setAgentFileContent: (name: AgentFileName, value: string) => void;
  saveAgentFiles: () => Promise<boolean>;
  initializeAgentFiles: (files: Partial<Record<AgentFileName, string>>) => Promise<boolean>;
  discardAgentFileChanges: () => void;
};

export const useAgentFilesEditor = (params: {
  client: GatewayClient | null | undefined;
  agentId: string | null | undefined;
}): UseAgentFilesEditorResult => {
  const { client, agentId } = params;
  const connection = client?.getLastHello?.();
  const owner = useMemo(() => ({ client, agentId, connection }), [agentId, client, connection]);
  const ownerRef = useRef<typeof owner | null>(null);
  const [agentFiles, setAgentFiles] = useState(createAgentFilesState);
  const [agentFilesLoading, setAgentFilesLoading] = useState(false);
  const [agentFilesSaving, setAgentFilesSaving] = useState(false);
  const [agentFilesDirty, setAgentFilesDirty] = useState(false);
  const [agentFilesError, setAgentFilesError] = useState<string | null>(null);
  const [agentFileErrors, setAgentFileErrors] = useState<Partial<Record<AgentFileName, string>>>({});
  const savedAgentFilesRef = useRef<AgentFilesState>(createAgentFilesState());
  const scopeRef = useRef(0);
  const readableFilesRef = useRef(new Set<AgentFileName>());
  const savingRef = useRef(false);

  const cloneAgentFilesState = useCallback((source: AgentFilesState): AgentFilesState => {
    const next = createAgentFilesState();
    for (const name of AGENT_FILE_NAMES) {
      next[name] = { ...source[name] };
    }
    return next;
  }, []);

  const clearAgentFiles = useCallback((loading: boolean) => {
    const empty = createAgentFilesState();
    savedAgentFilesRef.current = empty;
    readableFilesRef.current = new Set();
    savingRef.current = false;
    setAgentFiles(empty);
    setAgentFilesLoading(loading);
    setAgentFilesSaving(false);
    setAgentFilesDirty(false);
    setAgentFilesError(null);
    setAgentFileErrors({});
  }, []);

  const loadAgentFiles = useCallback(async () => {
    const scope = ++scopeRef.current;
    clearAgentFiles(true);
    const trimmedAgentId = agentId?.trim();
    if (!client || !trimmedAgentId) {
      setAgentFilesError(client ? t("Agent ID is missing for this agent.") : t("Gateway client is not available."));
      setAgentFilesLoading(false);
      return;
    }

    const results = await Promise.allSettled(AGENT_FILE_NAMES.map(async (name) =>
      readGatewayAgentFile({ client, agentId: trimmedAgentId, name }),
    ));
    if (scope !== scopeRef.current) return;
    const next = createAgentFilesState();
    const failures: Partial<Record<AgentFileName, string>> = {};
    for (const [index, result] of results.entries()) {
      const name = AGENT_FILE_NAMES[index];
      if (result.status === "fulfilled") {
        next[name] = result.value;
        readableFilesRef.current.add(name);
      } else {
        failures[name] = result.reason instanceof Error ? result.reason.message : t("Unable to read this profile file.");
      }
    }
    savedAgentFilesRef.current = next;
    setAgentFiles(next);
    setAgentFileErrors(failures);
    if (readableFilesRef.current.size === 0) setAgentFilesError(t("Unable to read files for the selected agent."));
    setAgentFilesLoading(false);
  }, [agentId, clearAgentFiles, client]);

  const persistFiles = useCallback(async (files: Partial<Record<AgentFileName, string>>) => {
    const trimmedAgentId = agentId?.trim();
    if (ownerRef.current !== owner || !client || !trimmedAgentId || savingRef.current || readableFilesRef.current.size === 0) return false;
    const scope = scopeRef.current;
    const next = cloneAgentFilesState(savedAgentFilesRef.current);
    savingRef.current = true;
    setAgentFilesSaving(true);
    setAgentFilesError(null);
    try {
      for (const [name, content] of Object.entries(files)) {
        if (scope !== scopeRef.current) return false;
        if (!isAgentFileName(name) || typeof content !== "string") continue;
        if (!readableFilesRef.current.has(name)) throw new Error(t("Unable to edit {name} for this profile.", { name }));
        if (next[name].exists && next[name].content === content) continue;
        const saved = await writeGatewayAgentFile({ client, agentId: trimmedAgentId, name, content });
        if (scope !== scopeRef.current) return false;
        next[name] = saved;
        savedAgentFilesRef.current = { ...savedAgentFilesRef.current, [name]: saved };
      }
      if (scope !== scopeRef.current) return false;
      setAgentFiles(next);
      setAgentFilesDirty(false);
      return true;
    } catch (error) {
      if (scope === scopeRef.current) {
        setAgentFilesError(error instanceof Error ? error.message : t("Failed to save agent files."));
      }
      return false;
    } finally {
      if (scope === scopeRef.current) {
        savingRef.current = false;
        setAgentFilesSaving(false);
      }
    }
  }, [agentId, client, cloneAgentFilesState, owner]);

  const saveAgentFiles = useCallback(async () => {
    const changed: Partial<Record<AgentFileName, string>> = {};
    for (const name of AGENT_FILE_NAMES) {
      if (agentFiles[name].content !== savedAgentFilesRef.current[name].content) changed[name] = agentFiles[name].content;
    }
    return persistFiles(changed);
  }, [agentFiles, persistFiles]);

  const setAgentFileContent = useCallback((name: AgentFileName, value: string) => {
    if (ownerRef.current !== owner || !readableFilesRef.current.has(name) || savingRef.current) return;

    setAgentFiles((prev) => ({
      ...prev,
      [name]: { ...prev[name], content: value },
    }));
    setAgentFilesDirty(true);
  }, [owner]);

  const discardAgentFileChanges = useCallback(() => {
    if (ownerRef.current !== owner || savingRef.current) return;
    setAgentFiles(cloneAgentFilesState(savedAgentFilesRef.current));
    setAgentFilesDirty(false);
    setAgentFilesError(null);
  }, [cloneAgentFilesState, owner]);

  useLayoutEffect(() => {
    ownerRef.current = owner;
    if (!client?.onStatus) {
      void loadAgentFiles();
      return () => { scopeRef.current += 1; ownerRef.current = null; };
    }
    const unsubscribe = client.onStatus((status) => {
      if (status === "connected") {
        void loadAgentFiles();
      } else {
        scopeRef.current += 1;
        clearAgentFiles(false);
        setAgentFilesError(t("Connect to the gateway to read this profile's files."));
      }
    });
    return () => {
      scopeRef.current += 1;
      ownerRef.current = null;
      unsubscribe();
    };
  }, [clearAgentFiles, client, loadAgentFiles, owner]);

  return {
    agentFiles,
    agentFilesLoading,
    agentFilesSaving,
    agentFilesDirty,
    agentFilesError,
    agentFileErrors,
    setAgentFileContent,
    saveAgentFiles,
    initializeAgentFiles: persistFiles,
    discardAgentFileChanges,
  };
};
