import { useGLTF } from "@react-three/drei";
import { cleanup, render } from "@testing-library/react";
import { useMemo, type RefObject } from "react";
import { Group, type Object3D } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentAvatarGlbModel } from "@/features/agents/components/AgentAvatarGlbModel";
import { type AvatarLimb } from "@/lib/avatars/glbInstance";
import { createDefaultAgentAvatarProfile, setAgentAvatarModel } from "@/lib/avatars/profile";

vi.mock("@react-three/drei", () => ({ useGLTF: vi.fn() }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(SVGElement.prototype, "add");
});

describe("cached GLB avatar rig", () => {
  it("binds a cached limb to the animated sibling even on the first commit", () => {
    const source = new Group();
    const limb = new Group();
    limb.name = "leftArm";
    limb.position.set(1, 2, 3);
    source.add(limb);
    vi.mocked(useGLTF).mockReturnValue({ scene: source } as ReturnType<typeof useGLTF>);

    const avatarMount = new Group();
    const leftArm = new Group();
    const onLoaded = vi.fn();
    const profile = setAgentAvatarModel(createDefaultAgentAvatarProfile("robot"), "orbital");
    Object.defineProperty(SVGElement.prototype, "add", {
      configurable: true,
      value: (object: Object3D) => avatarMount.add(object),
    });

    function Rig() {
      const limbTargets = useMemo<Record<AvatarLimb, RefObject<Group | null>>>(() => ({
        leftArm: { current: null },
        rightArm: { current: null },
        leftLeg: { current: null },
        rightLeg: { current: null },
      }), []);
      return (
        <svg>
          <AgentAvatarGlbModel profile={profile} limbTargets={limbTargets} onLoaded={onLoaded} />
          <g ref={(node) => { limbTargets.leftArm.current = node ? leftArm : null; }} />
        </svg>
      );
    }

    const view = render(<Rig />);
    const mountedLimb = leftArm.getObjectByName("leftArm");
    expect(mountedLimb?.parent).toBe(leftArm);
    expect(mountedLimb?.position.toArray()).toEqual([0, 0, 0]);
    expect(avatarMount.getObjectByName("leftArm")).toBeUndefined();
    expect(limb.position.toArray()).toEqual([1, 2, 3]);
    expect(onLoaded).toHaveBeenLastCalledWith(true);

    view.unmount();
    expect(leftArm.children).toHaveLength(0);
    expect(avatarMount.children).toHaveLength(0);
  });
});
