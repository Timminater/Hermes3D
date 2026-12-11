import type { FurnitureItem } from "@/features/retro-office/core/types";

export const MAX_WORKSPACE_PREFERENCES_BYTES = 512 * 1024;
const MAX_FURNITURE_ITEMS = 2_000;

export type OfficeWorkspacePreferences = {
  revision: number;
  furnitureRevision: number;
  onboardingCompleted: boolean | null;
  furniture: FurnitureItem[] | null;
};

export type OfficeWorkspacePreferencesPatch = {
  onboardingCompleted?: boolean;
  furniture?: FurnitureItem[];
};

export function isPreferenceObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const isLabel = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 128 && value.trim().length > 0;

const isCoordinate = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 100_000;

export function parseOfficeFurniture(value: unknown): FurnitureItem[] | null {
  if (!Array.isArray(value) || value.length > MAX_FURNITURE_ITEMS) return null;
  const ids = new Set<string>();
  const items: FurnitureItem[] = [];
  for (const raw of value) {
    if (!isPreferenceObject(raw)) return null;
    const { _uid, type, x, y, w, h, r, color, id, facing, vertical, elevation } = raw;
    if (!isLabel(_uid) || ids.has(_uid) || !isLabel(type) || !isCoordinate(x) || !isCoordinate(y)) {
      return null;
    }
    if ((w !== undefined && !isCoordinate(w)) || (h !== undefined && !isCoordinate(h)) ||
      (r !== undefined && !isCoordinate(r)) || (facing !== undefined && !isCoordinate(facing)) ||
      (elevation !== undefined && !isCoordinate(elevation)) ||
      (vertical !== undefined && typeof vertical !== "boolean") ||
      (color !== undefined && !isLabel(color)) || (id !== undefined && !isLabel(id))) {
      return null;
    }
    ids.add(_uid);
    items.push({ _uid, type, x, y, w, h, r, color, id, facing, vertical, elevation });
  }
  return items;
}

export function parseOfficeWorkspacePreferences(value: unknown): OfficeWorkspacePreferences | null {
  if (!isPreferenceObject(value)) return null;
  const { revision, onboardingCompleted } = value;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 ||
    (onboardingCompleted !== null && typeof onboardingCompleted !== "boolean")) return null;
  const furniture = value.furniture === null ? null : parseOfficeFurniture(value.furniture);
  if (furniture === null && value.furniture !== null) return null;
  const furnitureRevision = value.furnitureRevision ?? (furniture === null ? 0 : revision);
  if (typeof furnitureRevision !== "number" || !Number.isSafeInteger(furnitureRevision) ||
    furnitureRevision < 0 || furnitureRevision > revision) return null;
  return { revision, furnitureRevision, onboardingCompleted, furniture };
}
