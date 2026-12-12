import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveStateDir } from "@/lib/hermes/paths";
import type { OfficeLayoutSnapshot } from "@/lib/office/layoutSnapshot";
import {
  isPreferenceObject,
  parseOfficeWorkspacePreferences,
  type OfficeWorkspacePreferences,
  type OfficeWorkspacePreferencesPatch,
} from "@/lib/office/workspacePreferences";

type LayoutSnapshotStore = {
  schemaVersion: 2;
  snapshots: Record<string, OfficeLayoutSnapshot>;
  workspace: OfficeWorkspacePreferences;
};

const STORE_DIR = "hermes3d";
const STORE_FILE = "retro-office-layouts.json";

const ensureDirectory = (dirPath: string) => {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
};

const resolveStorePath = () => {
  const stateDir = resolveStateDir();
  const dir = path.join(stateDir, STORE_DIR);
  ensureDirectory(dir);
  return path.join(dir, STORE_FILE);
};

const defaultStore = (): LayoutSnapshotStore => ({
  schemaVersion: 2,
  snapshots: {},
  workspace: { revision: 0, furnitureRevision: 0, onboardingCompleted: null, furniture: null },
});

const readStore = (): { store: LayoutSnapshotStore; corrupt: boolean } => {
  const storePath = resolveStorePath();
  if (!fs.existsSync(storePath)) return { store: defaultStore(), corrupt: false };
  const raw = fs.readFileSync(storePath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { store: defaultStore(), corrupt: true };
  }
  if (!isPreferenceObject(parsed) || !isPreferenceObject(parsed.snapshots)) {
    return { store: defaultStore(), corrupt: true };
  }
  const snapshots = parsed.snapshots as LayoutSnapshotStore["snapshots"];
  if (parsed.schemaVersion === 1) {
    return { store: { ...defaultStore(), snapshots }, corrupt: false };
  }
  if (parsed.schemaVersion !== 2) throw new Error("Unsupported office layout store version.");
  const workspace = parseOfficeWorkspacePreferences(parsed.workspace);
  if (!workspace) return { store: { ...defaultStore(), snapshots }, corrupt: true };
  return { store: { schemaVersion: 2, snapshots, workspace }, corrupt: false };
};

const writeStore = (store: LayoutSnapshotStore, corrupt: boolean) => {
  const file = resolveStorePath();
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    if (corrupt) {
      const backup = `${file}.corrupt-${randomUUID()}`;
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(backup, 0o600);
    }
    const handle = fs.openSync(temporary, "wx", 0o600);
    try {
      fs.writeFileSync(handle, JSON.stringify(store), "utf8");
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    fs.renameSync(temporary, file);
    if (process.platform !== "win32") {
      const directory = fs.openSync(path.dirname(file), "r");
      try {
        fs.fsyncSync(directory);
      } finally {
        fs.closeSync(directory);
      }
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
};

const normalizeGatewayKey = (gatewayUrl: string) => gatewayUrl.trim();

export const loadOfficeLayoutSnapshot = (gatewayUrl: string) => {
  const key = normalizeGatewayKey(gatewayUrl);
  if (!key) return null;
  const { store } = readStore();
  return Object.hasOwn(store.snapshots, key) ? store.snapshots[key] : null;
};

export const saveOfficeLayoutSnapshot = (snapshot: OfficeLayoutSnapshot) => {
  const key = normalizeGatewayKey(snapshot.gatewayUrl);
  if (!key) {
    throw new Error("Gateway URL is required to save office layout snapshot.");
  }
  const { store, corrupt } = readStore();
  store.snapshots = { ...store.snapshots, [key]: snapshot };
  writeStore(store, corrupt);
  return snapshot;
};

export const loadOfficeWorkspacePreferences = () => readStore().store.workspace;

export function saveOfficeWorkspacePreferences(
  expectedRevision: number,
  patch: OfficeWorkspacePreferencesPatch,
  expectedFurnitureRevision?: number,
): { preferences: OfficeWorkspacePreferences; conflict: boolean } {
  // Read, compare and commit synchronously in the production Studio process.
  const { store, corrupt } = readStore();
  const current = store.workspace;
  const next = { ...current, ...patch };
  const furnitureChanged = JSON.stringify(current.furniture) !== JSON.stringify(next.furniture);
  if (current.onboardingCompleted === next.onboardingCompleted && !furnitureChanged) {
    return { preferences: current, conflict: false };
  }
  const conflict = expectedFurnitureRevision === undefined
    ? expectedRevision !== current.revision
    : expectedFurnitureRevision !== current.furnitureRevision;
  if (conflict) return { preferences: current, conflict: true };
  const revision = current.revision + 1;
  const preferences = { ...next, revision, furnitureRevision: furnitureChanged ? revision : current.furnitureRevision };
  writeStore({ ...store, workspace: preferences }, corrupt);
  return { preferences, conflict: false };
}
