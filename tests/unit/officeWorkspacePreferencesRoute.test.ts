import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "@/app/api/office/preferences/route";
import { saveSharedFurniture } from "@/features/retro-office/core/sharedFurnitureSave";
import { loadOfficeLayoutSnapshot } from "@/lib/office/layoutSnapshotStore";

let stateDir: string;
let storePath: string;
const put = (body: unknown) => PUT(new Request("http://localhost/api/office/preferences", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "office-workspace-"));
  storePath = path.join(stateDir, "hermes3d", "retro-office-layouts.json");
  vi.stubEnv("HERMES_STATE_DIR", stateDir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(stateDir, { recursive: true, force: true });
});

describe("shared office workspace preferences", () => {
  it("loads an empty layout and completed onboarding from disk even after re-importing the route", async () => {
    expect(await (await GET()).json()).toEqual({ preferences: { revision: 0, furnitureRevision: 0, onboardingCompleted: null, furniture: null } });
    expect((await put({ expectedRevision: 0, furniture: [{ _uid: "desk", type: "desk_cubicle", x: 10, y: 25 }] })).status).toBe(200);
    expect((await put({ expectedRevision: 1, furniture: [], onboardingCompleted: true })).status).toBe(200);
    // The PUT retry can return the same revision when the desired values are already saved.
    expect((await put({ expectedRevision: 1, furniture: [], onboardingCompleted: true })).status).toBe(200);
    vi.resetModules();
    const nextRoute = await import("@/app/api/office/preferences/route");
    expect(await (await nextRoute.GET()).json()).toEqual({ preferences: { revision: 2, furnitureRevision: 2, onboardingCompleted: true, furniture: [] } });
    if (process.platform !== "win32") expect(fs.statSync(storePath).mode & 0o777).toBe(0o600);
  });

  it("rejects stale changes and corrupt furniture payloads without replacing saved state", async () => {
    const saves = await Promise.all([
      put({ expectedRevision: 0, onboardingCompleted: true }),
      put({ expectedRevision: 0, furniture: [] }),
    ]);
    expect(saves.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await put({ expectedRevision: 1, furniture: [{ type: "wall", x: 0, y: "bad" }] })).status).toBe(400);
    expect((await put({ expectedRevision: 1, furniture: "x".repeat(513 * 1024) })).status).toBe(413);
    const { preferences } = await (await GET()).json();
    expect(preferences.revision).toBe(1);
  });

  it("rejects an old layout after this tab learns the new global revision through onboarding", async () => {
    const desk = { _uid: "desk", type: "desk_cubicle", x: 10, y: 25 };
    const tabA = (await (await GET()).json()).preferences;
    expect((await put({ expectedRevision: 0, furniture: [desk] })).status).toBe(200);
    const global = (await (await GET()).json()).preferences;
    expect((await put({ expectedRevision: global.revision, onboardingCompleted: true })).status).toBe(200);
    const afterOnboarding = (await (await GET()).json()).preferences;
    const clearAssignments = vi.fn();
    const draft: Array<typeof desk> = [];
    const resetUids = new Set([desk._uid]);
    const save = async (furniture: typeof draft, expectedFurnitureRevision: number) => {
      const response = await put({ expectedRevision: afterOnboarding.revision, expectedFurnitureRevision, furniture });
      if (!response.ok) throw new Error(`Layout save failed (${response.status})`);
      return (await response.json()).preferences.furnitureRevision;
    };
    await expect(saveSharedFurniture(save, draft, tabA.furnitureRevision, resetUids, clearAssignments))
      .rejects.toThrow("409");
    expect(clearAssignments).not.toHaveBeenCalled();
    expect((await (await GET()).json()).preferences.furniture).toEqual([desk]);
    await expect(saveSharedFurniture(save, draft, afterOnboarding.furnitureRevision, resetUids, clearAssignments))
      .resolves.toEqual({ revision: 3, clearedDeskUids: [desk._uid] });
    expect(clearAssignments).toHaveBeenCalledWith([desk._uid]);
  });

  it("preserves a version 1 published layout and copies corrupt data aside before a new write", async () => {
    const gatewayUrl = "ws://fixture.invalid";
    const snapshot = { gatewayUrl, timestamp: "2026-01-01", width: 100, height: 100, furniture: [] };
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(storePath, JSON.stringify({ schemaVersion: 1, snapshots: { [gatewayUrl]: snapshot } }));
    expect((await put({ expectedRevision: 0, onboardingCompleted: true })).status).toBe(200);
    expect(loadOfficeLayoutSnapshot(gatewayUrl)).toEqual(snapshot);
    fs.writeFileSync(storePath, "interrupted write");
    expect((await put({ expectedRevision: 0, furniture: [] })).status).toBe(200);
    const backup = fs.readdirSync(path.dirname(storePath)).find((name) => name.includes(".corrupt-"));
    expect(backup).toBeTruthy();
    expect(fs.readFileSync(path.join(path.dirname(storePath), backup!), "utf8")).toBe("interrupted write");
  });
});
