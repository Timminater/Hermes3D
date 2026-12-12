import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useOfficeProfileVisibility } from "@/features/office/hooks/useOfficeProfileVisibility";
import { filterOfficeSceneAgents, mapRemotePresenceAgentToOffice } from "@/features/office/officeSceneAgents";

const localGateway = "ws://work.test";
const otherGateway = "ws://separate.test";
const remoteProfile = mapRemotePresenceAgentToOffice({
  agentId: "default",
  name: "Remote default",
  state: "working",
});
const localProfiles = [
  { ...remoteProfile, id: "default", name: "Default" },
  { ...remoteProfile, id: "ops", name: "Operations" },
];

describe("office profile visibility", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("keeps all profiles visible by default and persists changes per gateway", () => {
    const { result, rerender, unmount } = renderHook(
      (gateway) => useOfficeProfileVisibility(gateway),
      { initialProps: localGateway },
    );
    expect(result.current.hiddenProfileIds.size).toBe(0);
    act(() => expect(result.current.setProfileVisible("default", false)).toBe(true));
    expect([...result.current.hiddenProfileIds]).toEqual(["default"]);

    rerender(otherGateway);
    expect(result.current.hiddenProfileIds.size).toBe(0);
    rerender(localGateway);
    expect([...result.current.hiddenProfileIds]).toEqual(["default"]);
    unmount();

    const remounted = renderHook(() => useOfficeProfileVisibility(localGateway));
    expect([...remounted.result.current.hiddenProfileIds]).toEqual(["default"]);
    act(() => expect(remounted.result.current.setProfileVisible("default", true)).toBe(true));
    expect(remounted.result.current.hiddenProfileIds.size).toBe(0);
  });

  it("updates a second scene reader and filters local avatars without removing remote namesakes", () => {
    const office = renderHook(() => useOfficeProfileVisibility(localGateway));
    const stream = renderHook(() => useOfficeProfileVisibility(localGateway));
    act(() => { office.result.current.setProfileVisible("default", false); });
    expect(filterOfficeSceneAgents(localProfiles, [remoteProfile], stream.result.current.hiddenProfileIds)
      .map(({ id }) => id)).toEqual(["ops", "remote:default"]);
    expect(localProfiles.map(({ id }) => id)).toEqual(["default", "ops"]);

    const key = localStorage.key(0)!;
    act(() => {
      localStorage.setItem(key, '["ops"]');
      window.dispatchEvent(new StorageEvent("storage", { key }));
    });
    expect([...stream.result.current.hiddenProfileIds]).toEqual(["ops"]);
  });

  it("keeps profiles visible when stored preferences are invalid", () => {
    localStorage.setItem("hermes3d.office.hidden-profiles:" + localGateway, "invalid");
    const { result } = renderHook(() => useOfficeProfileVisibility(localGateway));
    expect(result.current.hiddenProfileIds.size).toBe(0);
  });
});
