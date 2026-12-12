import { t } from "@/i18n";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  isPreferenceObject,
  parseOfficeWorkspacePreferences,
  type OfficeWorkspacePreferences,
  type OfficeWorkspacePreferencesPatch,
} from "@/lib/office/workspacePreferences";

const ROUTE = "/api/office/preferences";

async function readResponse(response: Response) {
  const body: unknown = await response.json();
  if (!isPreferenceObject(body)) throw new Error(t("Invalid office preferences response."));
  const preferences = parseOfficeWorkspacePreferences(body.preferences);
  return { preferences, error: typeof body.error === "string" ? body.error : null };
}

async function fetchPreferences(signal?: AbortSignal): Promise<OfficeWorkspacePreferences> {
  const response = await fetch(ROUTE, { cache: "no-store", signal });
  const result = await readResponse(response);
  if (!response.ok || !result.preferences) {
    throw new Error(result.error ?? t("Could not load shared office preferences."));
  }
  return result.preferences;
}

export function useSharedOfficePreferences() {
  const current = useRef<OfficeWorkspacePreferences | null>(null);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const writeGeneration = useRef(0);
  const [preferences, setPreferences] = useState<OfficeWorkspacePreferences | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const acceptPreferences = useCallback((next: OfficeWorkspacePreferences) => {
    if (current.current && current.current.revision > next.revision) return;
    current.current = next;
    setPreferences(next);
    setLoadError(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchPreferences(controller.signal).then((next) => {
      if (!controller.signal.aborted) acceptPreferences(next);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setLoadError(error instanceof Error ? error.message : t("Could not load the shared office."));
    });
    return () => controller.abort();
  }, [acceptPreferences]);

  const reload = useCallback(async () => {
    try {
      acceptPreferences(await fetchPreferences());
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : t("Could not reload the shared office."));
    }
  }, [acceptPreferences]);

  const save = useCallback((
    patch: OfficeWorkspacePreferencesPatch,
    expectedFurnitureRevision?: number,
  ): Promise<OfficeWorkspacePreferences> => {
    const generation = writeGeneration.current;
    const next = writes.current.then(async () => {
      if (generation !== writeGeneration.current) throw new Error(t("The shared office changed in another session."));
      const base = current.current ?? await fetchPreferences();
      const response = await fetch(ROUTE, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...patch, expectedRevision: base.revision, expectedFurnitureRevision }),
      });
      const result = await readResponse(response);
      if (response.status === 409) writeGeneration.current += 1;
      if (result.preferences) acceptPreferences(result.preferences);
      if (!response.ok || !result.preferences) {
        throw new Error(result.error ?? t("Could not save shared office preferences."));
      }
      return result.preferences;
    });
    writes.current = next.then(() => {}, () => {});
    return next;
  }, [acceptPreferences]);

  return { preferences, loadError, reload, save };
}
