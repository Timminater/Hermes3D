import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useHrOrganization } from "@/features/office/hr/useHrOrganization";
import { EMPTY_ORGANIZATION, type OfficeOrganization } from "@/features/office/organization/organizationState";

const employees = [{ agentId: "hr-manager", name: "HR Manager", department: "HR", role: "HR Manager", status: "active" }] as const;
const inventory = [{ _uid: "free", x: 1, y: 1 }];
const deskAgentIds = new Set(["hr-manager"]);
const assignments = {};

function waitUntilReleased() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

describe("scoped HR organization synchronization", () => {
  it("replans against the saved revision before placing a hire and does not resend a confirmed change", async () => {
    const saveOrganization = vi.fn<(next: OfficeOrganization) => Promise<void>>().mockResolvedValue();
    const saveDesks = vi.fn().mockResolvedValue(undefined);
    const scope = {};
    const { rerender } = renderHook(({ organization, desks }: { organization: OfficeOrganization; desks: Record<string, string> }) =>
      useHrOrganization({ scope, isCurrent: () => true, employees, organization, reloadOrganization: vi.fn(), saveOrganization,
        desks: inventory, deskAgentIds, assignments: desks, saveDesks }),
    { initialProps: { organization: EMPTY_ORGANIZATION, desks: assignments } });
    await waitFor(() => expect(saveOrganization).toHaveBeenCalledTimes(1));
    expect(saveDesks).not.toHaveBeenCalled();
    const saved = { ...saveOrganization.mock.calls[0][0], revision: 1 };
    rerender({ organization: saved, desks: assignments });
    await waitFor(() => expect(saveDesks).toHaveBeenCalledExactlyOnceWith([
      { deskUid: "free", agentId: "hr-manager", deskNumber: 1 },
    ], 1, {}));
    rerender({ organization: saved, desks: { free: "hr-manager" } });
    expect(saveOrganization).toHaveBeenCalledTimes(1);
    expect(saveDesks).toHaveBeenCalledTimes(1);
  });

  it("discards a departing gateway’s failure and makes no follow-up write to its desk map", async () => {
    const oldScope = {};
    const nextScope = {};
    const gate = waitUntilReleased();
    const oldSave = vi.fn<(next: OfficeOrganization) => Promise<void>>().mockImplementation(async () => {
      await gate.promise;
      throw new Error("Gateway changed");
    });
    const nextSave = vi.fn<(next: OfficeOrganization) => Promise<void>>().mockResolvedValue();
    const saveDesks = vi.fn().mockResolvedValue(undefined);
    let activeScope = oldScope;
    const { result, rerender } = renderHook(({ scope, saveOrganization, roster }: {
      scope: object; saveOrganization: typeof oldSave; roster: typeof employees | null;
    }) => useHrOrganization({ scope, employees: roster, organization: EMPTY_ORGANIZATION, isCurrent: () => scope === activeScope,
      reloadOrganization: vi.fn(), saveOrganization, desks: inventory, deskAgentIds, assignments, saveDesks }),
    { initialProps: { scope: oldScope, saveOrganization: oldSave, roster: employees as typeof employees | null } });
    await waitFor(() => expect(result.current.syncing).toBe(true));
    activeScope = nextScope;
    rerender({ scope: nextScope, saveOrganization: nextSave, roster: null });
    await act(async () => gate.release());
    expect(result.current.error).toBeNull();
    expect(saveDesks).not.toHaveBeenCalled();
    expect(nextSave).not.toHaveBeenCalled();
    rerender({ scope: nextScope, saveOrganization: nextSave, roster: employees });
    await waitFor(() => expect(nextSave).toHaveBeenCalledTimes(1));
    expect(oldSave).toHaveBeenCalledTimes(1);
  });
});
