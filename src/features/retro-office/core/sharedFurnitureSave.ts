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
