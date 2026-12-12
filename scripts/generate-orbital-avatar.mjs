import { writeFile } from "node:fs/promises";
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Scene,
  SphereGeometry,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

// GLTFExporter uses FileReader in browsers. Node's Blob provides the same bytes.
globalThis.FileReader ??= class FileReader {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};

const scene = new Scene();
scene.name = "Orbital";
const painted = (name, color, roughness = 0.6) =>
  new MeshStandardMaterial({ name, color, roughness, metalness: 0.12 });

const faceplate = painted("faceplate", 0xf7d7c2, 0.35);
const trim = painted("trim", 0x7c3aed, 0.46);
const shell = painted("shell", 0x7090ff, 0.45);
const legs = painted("legs", 0x2d3748);
const boots = painted("boots", 0x1a1a1a);
const visor = painted("visor", 0x142334, 0.25);
const joints = painted("joints", 0x39464d, 0.75);
const led = new MeshStandardMaterial({
  name: "led",
  color: 0x9ff7ef,
  emissive: 0x4fe8df,
  emissiveIntensity: 0.65,
  roughness: 0.65,
});

function add(parent, geometry, material, x, y, z) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function rounded(parent, size, material, x, y, z, radius = 0.012) {
  const geometry = mergeVertices(new RoundedBoxGeometry(...size, 1, radius));
  return add(parent, geometry, material, x, y, z);
}

function limb(name, x, y) {
  const group = new Group();
  group.name = name;
  group.position.set(x, y, 0);
  scene.add(group);
  return group;
}

rounded(scene, [0.19, 0.17, 0.11], shell, 0, 0.283, 0, 0.022);
rounded(scene, [0.14, 0.06, 0.095], joints, 0, 0.188, 0);
rounded(scene, [0.11, 0.068, 0.014], visor, 0, 0.29, 0.06);
rounded(scene, [0.066, 0.014, 0.007], led, 0, 0.3, 0.07, 0.003);
for (const x of [-0.025, 0, 0.025]) {
  add(scene, new BoxGeometry(0.011, 0.005, 0.006), trim, x, 0.275, 0.07);
}

add(scene, new CylinderGeometry(0.035, 0.043, 0.05, 8), joints, 0, 0.38, 0);
rounded(scene, [0.23, 0.17, 0.16], trim, 0, 0.477, 0, 0.027);
rounded(scene, [0.199, 0.129, 0.054], faceplate, 0, 0.467, 0.068, 0.017);
rounded(scene, [0.162, 0.077, 0.025], visor, 0, 0.48, 0.098, 0.018);
for (const side of [-1, 1]) {
  rounded(scene, [0.035, 0.018, 0.007], led, side * 0.041, 0.486, 0.113, 0.003);
  const fitting = add(scene, new CylinderGeometry(0.042, 0.042, 0.021, 10), joints, side * 0.116, 0.474, 0);
  fitting.rotation.z = Math.PI / 2;

  const arm = limb(side > 0 ? "leftArm" : "rightArm", side * 0.12, 0.28);
  add(arm, new SphereGeometry(0.035, 10, 6), trim, 0, 0.004, 0);
  rounded(arm, [0.052, 0.101, 0.063], shell, 0, -0.085, 0);
  rounded(arm, [0.046, 0.043, 0.054], joints, 0, -0.158, 0);

  const leg = limb(side > 0 ? "leftLeg" : "rightLeg", side * 0.045, 0.1);
  rounded(leg, [0.066, 0.122, 0.084], legs, 0, -0.012, 0);
  rounded(leg, [0.079, 0.045, 0.115], boots, 0, -0.0775, 0.014);
}
const antenna = add(scene, new CylinderGeometry(0.006, 0.01, 0.055, 8), joints, -0.059, 0.573, -0.01);
antenna.rotation.z = 0.19;
add(scene, new SphereGeometry(0.014, 10, 6), led, -0.064, 0.602, -0.01);

const binary = await new GLTFExporter().parseAsync(scene, { binary: true });
await writeFile(
  new URL("../public/office-assets/models/avatars/orbital.glb", import.meta.url),
  new Uint8Array(binary),
);
