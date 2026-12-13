import { loadFurniture } from "@/features/retro-office/core/persistence";
import {
  createCourtyardFurniture,
  type OfficeLayout,
} from "@/features/retro-office/core/courtyardLayout";

const preferenceKey = "hermes-office-layout-v1";

export function loadOfficeLayout(): OfficeLayout {
  try {
    const stored = localStorage.getItem(preferenceKey);
    return stored === "courtyard" || stored === "departments" || stored === "floors" ? stored : "standard";
  } catch {
    return "standard";
  }
}

export function saveOfficeLayout(layout: OfficeLayout) {
  try {
    localStorage.setItem(preferenceKey, layout);
  } catch {
    // The preference remains usable for the current session.
  }
}

export const courtyardFurnitureNamespace = (namespace: string) => `courtyard:${namespace}`;

export function loadCourtyardFurniture(namespace: string) {
  return loadFurniture(courtyardFurnitureNamespace(namespace)) ?? createCourtyardFurniture();
}

const deskKey = (namespace: string) => `hermes-office-courtyard-desks-v1:${namespace}`;

export function loadCourtyardDeskAssignments(namespace: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(deskKey(namespace)) ?? "{}");
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([uid, agentId]) => uid && typeof agentId === "string" && agentId),
    );
  } catch {
    return {};
  }
}

export function saveCourtyardDeskAssignments(namespace: string, assignments: Record<string, string>) {
  try {
    localStorage.setItem(deskKey(namespace), JSON.stringify(assignments));
  } catch {
    // The current scene can keep using its in-memory links.
  }
}
