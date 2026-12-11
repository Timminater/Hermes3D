"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  const [agentFiles, setAgentFiles] = useState(createAgentFilesState);
  const [agentFilesLoading, setAgentFilesLoading] = useState(false);
  const [agentFilesSaving, setAgentFilesSaving] = useState(false);
  const [agentFilesDirty, setAgentFilesDirty] = useState(false);
  const [agentFilesError, setAgentFilesError] = useState<string | null>(null);
  const savedAgentFilesRef = useRef<AgentFilesState>(createAgentFilesState());
  const scopeRef = useRef(0);

  const cloneAgentFilesState = useCallback((source: AgentFilesState): AgentFilesState => {
    const next = createAgentFilesState();
    for (const name of AGENT_FILE_NAMES) {
      next[name] = { ...source[name] };
    }
    return next;
  }, []);

  const loadAgentFiles = useCallback(async () => {
    const scope = ++scopeRef.current;
    setAgentFilesLoading(true);
    setAgentFilesError(null);

    try {
      const trimmedAgentId = agentId?.trim();
      if (!trimmedAgentId) {
        const emptyState = createAgentFilesState();
        savedAgentFilesRef.current = emptyState;
        setAgentFiles(emptyState);
        setAgentFilesDirty(false);
        setAgentFilesError("Agent ID is missing for this agent.");
        return;
      }

      if (!client) {
        setAgentFilesError("Gateway client is not available.");
        return;
      }

      const results = await Promise.all(
        AGENT_FILE_NAMES.map(async (name) => {
          const file = await readGatewayAgentFile({ client, agentId: trimmedAgentId, name });
          return {
            name,
            content: file.content,
            exists: file.exists,
            path: file.path,
            workspace: file.workspace,
          };
        })
      );

      const nextState = createAgentFilesState();
      for (const file of results) {
        if (!isAgentFileName(file.name)) continue;
        nextState[file.name] = {
          content: file.content ?? "",
          exists: Boolean(file.exists),
          path: file.path ?? null,
          workspace: file.workspace ?? null,
        };
      }

      if (scope !== scopeRef.current) return;
      savedAgentFilesRef.current = nextState;
      setAgentFiles(nextState);
      setAgentFilesDirty(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to load agent files.";
      if (scope === scopeRef.current) setAgentFilesError(message);
    } finally {
      if (scope === scopeRef.current) setAgentFilesLoading(false);
    }
  }, [agentId, client]);

  const saveAgentFiles = useCallback(async () => {
    const scope = scopeRef.current;
    setAgentFilesSaving(true);
    setAgentFilesError(null);

    try {
      const trimmedAgentId = agentId?.trim();
      if (!trimmedAgentId) {
        setAgentFilesError("Agent ID is missing for this agent.");
        return false;
      }

      if (!client) {
        setAgentFilesError("Gateway client is not available.");
        return false;
      }

      const nextState = cloneAgentFilesState(savedAgentFilesRef.current);
      for (const name of AGENT_FILE_NAMES) {
        if (scope !== scopeRef.current) return false;
        if (agentFiles[name].content === nextState[name].content) continue;
        nextState[name] = await writeGatewayAgentFile({
          client, agentId: trimmedAgentId, name, content: agentFiles[name].content,
        });
        if (scope === scopeRef.current) savedAgentFilesRef.current[name] = nextState[name];
      }
      if (scope !== scopeRef.current) return false;
      savedAgentFilesRef.current = nextState;
      setAgentFiles(nextState);
      setAgentFilesDirty(false);
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save agent files.";
      if (scope === scopeRef.current) setAgentFilesError(message);
      return false;
    } finally {
      if (scope === scopeRef.current) setAgentFilesSaving(false);
    }
  }, [agentFiles, agentId, client, cloneAgentFilesState]);

  const initializeAgentFiles = useCallback(
    async (files: Partial<Record<AgentFileName, string>>) => {
      const scope = scopeRef.current;
      setAgentFilesSaving(true);
      setAgentFilesError(null);

      try {
        const trimmedAgentId = agentId?.trim();
        if (!trimmedAgentId) {
          setAgentFilesError("Agent ID is missing for this agent.");
          return false;
        }

        if (!client) {
          setAgentFilesError("Gateway client is not available.");
          return false;
        }

        const nextState = cloneAgentFilesState(savedAgentFilesRef.current);
        for (const [name, content] of Object.entries(files)) {
          if (scope !== scopeRef.current) return false;
          if (!isAgentFileName(name) || typeof content !== "string") continue;
          if (nextState[name].exists && nextState[name].content === content) continue;
          nextState[name] = await writeGatewayAgentFile({ client, agentId: trimmedAgentId, name, content });
          if (scope === scopeRef.current) savedAgentFilesRef.current[name] = nextState[name];
        }
        if (scope !== scopeRef.current) return false;
        savedAgentFilesRef.current = nextState;
        setAgentFiles(nextState);
        setAgentFilesDirty(false);
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to initialize agent files.";
        if (scope === scopeRef.current) setAgentFilesError(message);
        return false;
      } finally {
        if (scope === scopeRef.current) setAgentFilesSaving(false);
      }
    },
    [agentId, client, cloneAgentFilesState]
  );

  const setAgentFileContent = useCallback((name: AgentFileName, value: string) => {
    if (!isAgentFileName(name)) return;

    setAgentFiles((prev) => ({
      ...prev,
      [name]: { ...prev[name], content: value },
    }));
    setAgentFilesDirty(true);
  }, []);

  const discardAgentFileChanges = useCallback(() => {
    setAgentFiles(cloneAgentFilesState(savedAgentFilesRef.current));
    setAgentFilesDirty(false);
    setAgentFilesError(null);
  }, [cloneAgentFilesState]);

  useEffect(() => {
    setAgentFilesSaving(false);
    void loadAgentFiles();
    return () => { scopeRef.current += 1; };
  }, [loadAgentFiles]);

  return {
    agentFiles,
    agentFilesLoading,
    agentFilesSaving,
    agentFilesDirty,
    agentFilesError,
    setAgentFileContent,
    saveAgentFiles,
    initializeAgentFiles,
    discardAgentFileChanges,
  };
};
