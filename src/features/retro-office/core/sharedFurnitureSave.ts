import type { FurnitureItem } from "@/features/retro-office/core/types";

export async function saveSharedFurniture(
  save: (items: FurnitureItem[], expectedRevision: number) => Promise<number>,
  items: FurnitureItem[],
  expectedRevision: number,
  pendingDeskResets: ReadonlySet<string>,
  resetDeskAssignments?: (deskUids: string[]) => void,
) {
  const deskUids = [...pendingDeskResets];
  const revision = await save(items, expectedRevision);
  if (deskUids.length) resetDeskAssignments?.(deskUids);
  return { revision, clearedDeskUids: deskUids };
}

export async function finishSharedFurnitureSwitch({
  readDraft,
  readSaved,
  readPending,
  save,
  switchRenderer,
}: {
  readDraft: () => FurnitureItem[];
  readSaved: () => FurnitureItem[] | null;
  readPending: () => Promise<boolean> | null;
  save: (items: FurnitureItem[]) => Promise<boolean>;
  switchRenderer: () => void;
}) {
  while (true) {
    const pending = readPending();
    if (pending) {
      if (!await pending) return;
      continue;
    }
    const latest = readDraft();
    if (latest === readSaved()) {
      switchRenderer();
      return;
    }
    if (!await save(latest)) return;
  }
}

export function scheduleSharedFurnitureAutosave(
  readUnsavedDraft: () => FurnitureItem[] | null,
  save: (items: FurnitureItem[]) => Promise<boolean>,
) {
  if (!readUnsavedDraft()) return;
  const timer = window.setTimeout(() => {
    // Hydration or another write may have settled while this timer waited.
    const latest = readUnsavedDraft();
    if (latest) void save(latest);
  }, 300);
  return () => window.clearTimeout(timer);
}
