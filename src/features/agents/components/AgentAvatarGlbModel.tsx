"use client";

import { useGLTF } from "@react-three/drei";
import {
  Component,
  Suspense,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
} from "react";
import type { Group, Object3D } from "three";
import {
  AVATAR_LIMBS,
  createAvatarGlbInstance,
  type AvatarLimb,
} from "@/lib/avatars/glbInstance";
import { type AgentAvatarProfile, getAgentAvatarModel } from "@/lib/avatars/profile";

type GlbModelProps = {
  profile: AgentAvatarProfile;
  limbTargets?: Record<AvatarLimb, RefObject<Group | null>>;
  onLoaded: (loaded: boolean) => void;
};

export class AvatarAssetBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function GlbScene({ url, profile, limbTargets, onLoaded }: GlbModelProps & { url: string }) {
  const { scene } = useGLTF(url);
  const mount = useRef<Group>(null);
  const instance = useRef<ReturnType<typeof createAvatarGlbInstance>>(null);

  useEffect(() => {
    // A cached model can mount before later sibling limb refs attach.
    const target = mount.current;
    if (!target) return;

    const avatar = createAvatarGlbInstance(scene);
    const limbs: Object3D[] = [];
    if (limbTargets) {
      for (const name of AVATAR_LIMBS) {
        const part = avatar.scene.getObjectByName(name);
        const limbTarget = limbTargets[name].current;
        if (!part || !limbTarget) continue;

        // Office groups already supply the model's rest pivot and animation.
        part.position.set(0, 0, 0);
        limbTarget.add(part);
        limbs.push(part);
      }
    }

    target.add(avatar.scene);
    instance.current = avatar;
    onLoaded(true);

    return () => {
      onLoaded(false);
      instance.current = null;
      avatar.scene.removeFromParent();
      for (const limb of limbs) limb.removeFromParent();
      avatar.dispose();
    };
  }, [limbTargets, onLoaded, scene]);

  useEffect(() => {
    instance.current?.updateColors(profile);
  }, [profile, limbTargets, scene]);

  return <group ref={mount} name="optional-avatar-model" />;
}

export function AgentAvatarGlbModel(props: GlbModelProps) {
  const model = getAgentAvatarModel(props.profile.model);
  if (!model) return null;
  return (
    <AvatarAssetBoundary key={model.url}>
      <Suspense fallback={null}>
        <GlbScene {...props} url={model.url} />
      </Suspense>
    </AvatarAssetBoundary>
  );
}
