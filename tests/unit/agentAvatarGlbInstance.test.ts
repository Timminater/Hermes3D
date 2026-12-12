// @vitest-environment node

import { readFile } from "node:fs/promises";
import { type BufferGeometry, Group, Mesh, MeshStandardMaterial, Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { describe, expect, it, vi } from "vitest";
import { AVATAR_LIMBS, createAvatarGlbInstance } from "@/lib/avatars/glbInstance";
import { AGENT_AVATAR_MODELS, createDefaultAgentAvatarProfile } from "@/lib/avatars/profile";

describe("optional avatar GLB instances", () => {
  it("parses the bundled GLB and preserves cache ownership across repeated avatar switches", async () => {
    const bytes = await readFile(new URL(`../../public${AGENT_AVATAR_MODELS.orbital.url}`, import.meta.url));
    const { scene } = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, "");
    for (const limb of AVATAR_LIMBS) {
      expect(scene.getObjectByName(limb)?.children.length).toBeGreaterThan(0);
    }

    const getShell = (group: Group) => {
      const match = group.getObjectsByProperty("isMesh", true).find(
        (object): object is Mesh<BufferGeometry, MeshStandardMaterial> =>
          object instanceof Mesh && object.material instanceof MeshStandardMaterial
          && object.material.name === "shell",
      );
      if (!match) throw new Error("Missing Orbital shell");
      return match;
    };
    const source = getShell(scene);
    const originalColor = source.material.color.getHexString();
    const cacheDispose = vi.fn();
    source.material.addEventListener("dispose", cacheDispose);
    source.geometry.addEventListener("dispose", cacheDispose);

    const otherAvatar = createAvatarGlbInstance(scene);
    const otherShell = getShell(otherAvatar.scene);
    const profile = createDefaultAgentAvatarProfile("smoke");
    otherAvatar.updateColors({ ...profile, clothing: { ...profile.clothing, topColor: "#f43f5e" } });

    for (let index = 0; index < 3; index += 1) {
      const avatar = createAvatarGlbInstance(scene);
      const shell = getShell(avatar.scene);
      const ownedDispose = vi.fn();
      shell.material.addEventListener("dispose", ownedDispose);
      avatar.updateColors({ ...profile, clothing: { ...profile.clothing, topColor: "#34d399" } });

      expect(shell.material.color.getHexString()).toBe("34d399");
      expect(otherShell.material.color.getHexString()).toBe("f43f5e");
      expect(source.material.color.getHexString()).toBe(originalColor);
      expect(shell.geometry).toBe(source.geometry);
      expect(shell.material).not.toBe(source.material);
      avatar.dispose();
      avatar.dispose();
      expect(ownedDispose).toHaveBeenCalledTimes(1);
    }
    otherAvatar.dispose();
    expect(cacheDispose).not.toHaveBeenCalled();
  });

  it("clones shared and array materials once per instance while retaining cached maps", () => {
    const texture = new Texture();
    const material = new MeshStandardMaterial({ name: "shell", map: texture });
    const disposeTexture = vi.fn();
    texture.addEventListener("dispose", disposeTexture);

    const source = new Group();
    source.add(new Mesh(undefined, [material, material]), new Mesh(undefined, material));
    const avatar = createAvatarGlbInstance(source);
    const [several, single] = avatar.scene.children as [
      Mesh<BufferGeometry, MeshStandardMaterial[]>,
      Mesh<BufferGeometry, MeshStandardMaterial>,
    ];

    expect(several.material[0]).toBe(several.material[1]);
    expect(several.material[0]).toBe(single.material);
    expect(single.material).not.toBe(material);
    expect(single.material.map).toBe(texture);
    const disposeMaterial = vi.fn();
    single.material.addEventListener("dispose", disposeMaterial);
    avatar.dispose();
    expect(disposeMaterial).toHaveBeenCalledTimes(1);
    expect(disposeTexture).not.toHaveBeenCalled();
  });
});
