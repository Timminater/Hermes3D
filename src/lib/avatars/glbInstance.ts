import { type Group, type Material, Mesh, MeshStandardMaterial } from "three";
import type { AgentAvatarProfile } from "./profile";

export const AVATAR_LIMBS = ["leftArm", "rightArm", "leftLeg", "rightLeg"] as const;
export type AvatarLimb = (typeof AVATAR_LIMBS)[number];

export function createAvatarGlbInstance(source: Group) {
  const scene = source.clone(true);
  const materials = new Map<Material, Material>();
  const cloneMaterial = (material: Material) => {
    const existing = materials.get(material);
    if (existing) return existing;
    const clone = material.clone();
    materials.set(material, clone);
    return clone;
  };

  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.material = Array.isArray(object.material)
      ? object.material.map(cloneMaterial)
      : cloneMaterial(object.material);
    object.castShadow = true;
    object.receiveShadow = true;
  });

  return {
    scene,
    updateColors(profile: AgentAvatarProfile) {
      const colors: Record<string, string> = {
        faceplate: profile.body.skinTone,
        trim: profile.hair.color,
        shell: profile.clothing.topColor,
        legs: profile.clothing.bottomColor,
        boots: profile.clothing.shoesColor,
      };
      for (const material of materials.values()) {
        if (material instanceof MeshStandardMaterial && Object.hasOwn(colors, material.name)) {
          material.color.set(colors[material.name]);
        }
      }
    },
    dispose() {
      // The loader cache owns geometries and any textures. Only materials
      // created for this avatar are released when its instance is removed.
      for (const material of materials.values()) material.dispose();
      materials.clear();
    },
  };
}
