"use client";

// Atmosphere and cinematic rendering systems for the immersive office:
// image-based lighting from a bundled CC0 HDRI sky, a physically-plausible
// sun rig with soft shadows, depth fog, a slow daylight drift, exterior
// grounds (plaza apron, lawn, trees), drifting dust motes, and the
// post-processing chain (ambient occlusion, bloom, vignette, filmic tone
// mapping, SMAA, follow-cam depth of field).

import { Environment } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  Bloom,
  DepthOfField,
  EffectComposer,
  N8AO,
  SMAA,
  ToneMapping,
  Vignette,
} from "@react-three/postprocessing";
import type { DepthOfFieldEffect } from "postprocessing";
import { ToneMappingMode } from "postprocessing";
import { Suspense, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import type { DepartmentWing } from "@/features/retro-office/core/departmentRoomGeometry";
import type { GraphicsQualityConfig } from "@/features/retro-office/core/graphicsQuality";
import {
  CANVAS_H,
  CANVAS_W,
  SCALE,
  WORLD_H,
  WORLD_W,
} from "@/features/retro-office/core/constants";
import {
  LOCAL_OFFICE_CANVAS_HEIGHT,
  LOCAL_OFFICE_CANVAS_WIDTH,
} from "@/features/retro-office/core/district";
import { toWorld } from "@/features/retro-office/core/geometry";
import {
  getConcreteTextures,
  withRepeat,
} from "@/features/retro-office/core/proceduralTextures";

export const OFFICE_ENVIRONMENT_HDR = "/office-assets/env/office_env_1k.hdr";

/** Half-extent of the sun shadow frustum — covers the whole district. */
const SHADOW_EXTENT = Math.max(WORLD_W, WORLD_H) * 0.72;

/** Period of the subtle daylight drift, in seconds. */
const DAYLIGHT_DRIFT_PERIOD = 480;

const SUN_BASE_POSITION = new THREE.Vector3(16, 24, 13);
const LODGE_SUN_POSITION: [number, number, number] = [-18, 15, 11];
const SUN_WARM = new THREE.Color("#ffe3bd");
const SUN_NEUTRAL = new THREE.Color("#fff4e4");

/** Deterministic hash so the exterior looks identical across sessions. */
const hash1 = (n: number) => {
  let h = (n + 1) * 374761393;
  h = (h ^ (h >> 13)) * 1274126177;
  h ^= h >> 16;
  return (h >>> 0) / 4294967295;
};

/**
 * Slowly drifts the sun between a warm golden tone and neutral daylight so
 * the office feels alive without ever leaving flattering light. Kept subtle
 * on purpose — hard day/night swings fight the fixed HDRI sky.
 */
function DaylightDrift({
  sunRef,
}: {
  sunRef: MutableRefObject<THREE.DirectionalLight | null>;
}) {
  const elapsedRef = useRef(0);

  useFrame((_, delta) => {
    const sun = sunRef.current;
    if (!sun) return;
    elapsedRef.current += delta;
    const phase =
      (Math.sin((elapsedRef.current / DAYLIGHT_DRIFT_PERIOD) * Math.PI * 2) + 1) / 2;
    sun.intensity = 3.05 + phase * 0.5;
    sun.color.copy(SUN_WARM).lerp(SUN_NEUTRAL, phase);
    // Sun swings a few degrees across the sky over the drift period.
    const sway = (phase - 0.5) * 6;
    sun.position.set(
      SUN_BASE_POSITION.x + sway,
      SUN_BASE_POSITION.y,
      SUN_BASE_POSITION.z - sway * 0.5,
    );
  });

  return null;
}

/** Simple procedural park tree: tapered trunk plus a clustered canopy. */
function ParkTree({
  position,
  scale,
  seed,
}: {
  position: [number, number, number];
  scale: number;
  seed: number;
}) {
  const canopyColors = ["#4d7038", "#5a7f40", "#446331"];
  const lean = (hash1(seed * 7) - 0.5) * 0.14;

  return (
    <group position={position} scale={[scale, scale, scale]} rotation={[0, 0, lean]}>
      <mesh position={[0, 0.8, 0]} castShadow>
        <cylinderGeometry args={[0.09, 0.14, 1.6, 8]} />
        <meshStandardMaterial color="#5d4a36" roughness={0.95} />
      </mesh>
      {[0, 1, 2].map((index) => {
        const angle = hash1(seed * 13 + index) * Math.PI * 2;
        const spread = 0.28 + hash1(seed * 17 + index) * 0.2;
        return (
          <mesh
            key={index}
            position={[
              Math.cos(angle) * spread * 0.6,
              1.7 + index * 0.34,
              Math.sin(angle) * spread * 0.6,
            ]}
            castShadow
          >
            <sphereGeometry args={[0.85 - index * 0.16, 12, 10]} />
            <meshStandardMaterial
              color={canopyColors[(seed + index) % canopyColors.length]}
              roughness={1}
            />
          </mesh>
        );
      })}
    </group>
  );
}

function PineTree({
  position,
  scale,
  seed,
}: {
  position: [number, number, number];
  scale: number;
  seed: number;
}) {
  const canopyColors = ["#314937", "#405a3f", "#526747"];
  return (
    <group position={position} scale={scale * 1.2} rotation={[0, hash1(seed) * Math.PI, 0]}>
      <mesh position={[0, 0.7, 0]} castShadow>
        <cylinderGeometry args={[0.08, 0.13, 1.4, 8]} />
        <meshStandardMaterial color="#614631" roughness={0.96} />
      </mesh>
      {canopyColors.map((color, index) => (
        <mesh key={color} position={[0, 1.45 + index * 0.56, 0]} castShadow>
          <coneGeometry args={[0.95 - index * 0.21, 1.46, 8]} />
          <meshStandardMaterial color={color} roughness={1} />
        </mesh>
      ))}
    </group>
  );
}

const DUST_COUNT = 220;

/**
 * Faint warm dust motes drifting through the office air — invisible from
 * afar, magical up close and in follow-cam.
 */
function DustMotes({
  centerX,
  centerZ,
  extentX,
  extentZ,
}: {
  centerX: number;
  centerZ: number;
  extentX: number;
  extentZ: number;
}) {
  const pointsRef = useRef<THREE.Points>(null);
  const { positions, speeds, phases } = useMemo(() => {
    const positionsArray = new Float32Array(DUST_COUNT * 3);
    const speedsArray = new Float32Array(DUST_COUNT);
    const phasesArray = new Float32Array(DUST_COUNT);
    for (let index = 0; index < DUST_COUNT; index += 1) {
      positionsArray[index * 3] = centerX + (hash1(index * 3 + 1) - 0.5) * extentX;
      positionsArray[index * 3 + 1] = 0.15 + hash1(index * 3 + 2) * 2.1;
      positionsArray[index * 3 + 2] = centerZ + (hash1(index * 3 + 3) - 0.5) * extentZ;
      speedsArray[index] = 0.02 + hash1(index * 5 + 4) * 0.05;
      phasesArray[index] = hash1(index * 7 + 5) * Math.PI * 2;
    }
    return { positions: positionsArray, speeds: speedsArray, phases: phasesArray };
  }, [centerX, centerZ, extentX, extentZ]);

  useFrame(({ clock }) => {
    const points = pointsRef.current;
    if (!points) return;
    const attribute = points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const array = attribute.array as Float32Array;
    const time = clock.elapsedTime;
    for (let index = 0; index < DUST_COUNT; index += 1) {
      let y = array[index * 3 + 1] + speeds[index] * 0.016;
      if (y > 2.4) y = 0.15;
      array[index * 3 + 1] = y;
      array[index * 3] += Math.sin(time * 0.3 + phases[index]) * 0.0006;
      array[index * 3 + 2] += Math.cos(time * 0.24 + phases[index]) * 0.0006;
    }
    attribute.needsUpdate = true;
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        color="#ffe9c4"
        size={0.032}
        sizeAttenuation
        transparent
        opacity={0.32}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}

export function buildOfficeGroundsTrees({ centerX, centerZ, width, height, occupiedFloor }: {
  centerX: number;
  centerZ: number;
  width: number;
  height: number;
  occupiedFloor?: DepartmentWing["floor"];
}) {
  const floorStart = occupiedFloor && toWorld(occupiedFloor.x, occupiedFloor.y);
  const floorEnd = occupiedFloor && toWorld(occupiedFloor.x + occupiedFloor.w, occupiedFloor.y + occupiedFloor.h);
  const trees: Array<{ position: [number, number, number]; scale: number; seed: number }> = [];
  const count = 18;
  for (let index = 0; index < count; index += 1) {
    const angle = ((index + 0.5) / count) * Math.PI * 2;
    const x = centerX + Math.cos(angle) * (width / 2 + 6 + hash1(index * 11) * 10);
    const z = centerZ + Math.sin(angle) * (height / 2 + 6 + hash1(index * 19) * 10);
    const scale = 0.85 + hash1(index * 23) * 0.7;
    const canopy = 1.3 * scale;
    if (floorStart && floorEnd && x + canopy >= floorStart[0] && x - canopy <= floorEnd[0] &&
      z + canopy >= floorStart[2] && z - canopy <= floorEnd[2]) continue;
    trees.push({ position: [x, 0, z], scale, seed: index + 1 });
  }
  return trees;
}

export function SceneAtmosphere({
  config,
  reducedMotion = false,
  remoteOfficeEnabled = true,
  forestLodge = false,
  occupiedFloor,
  overviewDistance,
}: {
  config: GraphicsQualityConfig;
  reducedMotion?: boolean;
  remoteOfficeEnabled?: boolean;
  forestLodge?: boolean;
  occupiedFloor?: DepartmentWing["floor"];
  overviewDistance?: number;
}) {
  const sunRef = useRef<THREE.DirectionalLight | null>(null);
  const apronConcrete = useMemo(
    () => withRepeat(getConcreteTextures(), 12, 12),
    [],
  );

  useLayoutEffect(() => {
    const shadow = sunRef.current?.shadow;
    if (!shadow?.map) return;
    // Three.js allocates the shadow target on first use and reuses it
    // until it is cleared, even when shadow.mapSize changes.
    shadow.map.dispose();
    shadow.map = null;
  }, [config.shadows, config.shadowMapSize]);

  // The active grounds match the district when the remote office is shown,
  // otherwise just the local office footprint.
  const [districtCenterX, , districtCenterZ] = toWorld(CANVAS_W / 2, CANVAS_H / 2);
  const [localCenterX, , localCenterZ] = toWorld(
    LOCAL_OFFICE_CANVAS_WIDTH / 2,
    LOCAL_OFFICE_CANVAS_HEIGHT / 2,
  );
  const groundCenterX = remoteOfficeEnabled ? districtCenterX : localCenterX;
  const groundCenterZ = remoteOfficeEnabled ? districtCenterZ : localCenterZ;
  const groundWidth = remoteOfficeEnabled ? CANVAS_W * SCALE : LOCAL_OFFICE_CANVAS_WIDTH * SCALE;
  const groundHeight = remoteOfficeEnabled
    ? CANVAS_H * SCALE
    : LOCAL_OFFICE_CANVAS_HEIGHT * SCALE;

  const trees = useMemo(() => buildOfficeGroundsTrees({
    centerX: groundCenterX, centerZ: groundCenterZ, width: groundWidth, height: groundHeight, occupiedFloor,
  }), [groundCenterX, groundCenterZ, groundHeight, groundWidth, occupiedFloor]);

  const GroundsTree = forestLodge ? PineTree : ParkTree;
  const fogNear = Math.max(forestLodge ? 38 : 58, (overviewDistance ?? 0) * 0.95);
  const fogFar = Math.max(forestLodge ? 118 : 165, (overviewDistance ?? 0) * 1.6);
  return (
    <>
      {/* Depth fog — pushes the far grounds into soft haze for scale. */}
      <fog attach="fog" args={[forestLodge ? "#adb29a" : "#c3cedb", fogNear, fogFar]} />

      {/* Sky + image-based lighting from the bundled CC0 HDRI. */}
      <Suspense fallback={null}>
        <Environment
          files={OFFICE_ENVIRONMENT_HDR}
          background
          backgroundBlurriness={forestLodge ? 0.18 : 0.04}
          backgroundIntensity={forestLodge ? 0.85 : 1}
          environmentIntensity={forestLodge ? 0.45 : 0.55}
          backgroundRotation={[0, Math.PI * 0.85, 0]}
          environmentRotation={[0, Math.PI * 0.85, 0]}
        />
      </Suspense>

      {/* Sky/ground bounce fill. */}
      <hemisphereLight args={forestLodge ? ["#fff0ce", "#626546", 0.58] : ["#cfe0f4", "#8a6b4d", 0.38]} />

      {/* Warm key sun with tight, high-resolution soft shadows. */}
      <directionalLight
        ref={sunRef}
        position={forestLodge ? LODGE_SUN_POSITION : SUN_BASE_POSITION.toArray()}
        intensity={forestLodge ? 2.45 : 3.3}
        color={forestLodge ? "#ffce94" : "#ffedd2"}
        castShadow={config.shadows}
        shadow-mapSize={[config.shadowMapSize, config.shadowMapSize]}
        shadow-bias={-0.00015}
        shadow-normalBias={0.025}
        shadow-radius={4}
        shadow-camera-left={-SHADOW_EXTENT}
        shadow-camera-right={SHADOW_EXTENT}
        shadow-camera-top={SHADOW_EXTENT}
        shadow-camera-bottom={-SHADOW_EXTENT}
        shadow-camera-near={1}
        shadow-camera-far={90}
      />

      {/* Cool sky fill from the opposite side — lifts shadowed faces. */}
      <directionalLight
        position={forestLodge ? [14, 12, -10] : [-14, 12, -10]}
        intensity={forestLodge ? 0.46 : 0.55}
        color={forestLodge ? "#d4dfbd" : "#a7c4ef"}
      />

      {/* Concrete plaza apron directly around the building. */}
      <mesh
        position={[groundCenterX, -0.045, groundCenterZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[groundWidth + 9, groundHeight + 9]} />
        <meshStandardMaterial
          color={forestLodge ? "#827d65" : "#9a998f"}
          map={apronConcrete.map}
          roughnessMap={apronConcrete.roughnessMap}
          normalMap={apronConcrete.normalMap}
          normalScale={[0.5, 0.5]}
          roughness={1}
          metalness={0}
        />
      </mesh>

      {/* Vast lawn so the office sits on land instead of floating in the
          sky — the fog fades it into the horizon. */}
      <mesh position={[0, -0.06, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[420, 48]} />
        <meshStandardMaterial color={forestLodge ? "#434f36" : "#55654a"} roughness={1} metalness={0} />
      </mesh>

      {/* Park trees ringing the campus. */}
      {trees.map((tree) => (
        <GroundsTree
          key={tree.seed}
          position={tree.position}
          scale={tree.scale}
          seed={tree.seed}
        />
      ))}

      {/* Drifting dust motes over the office interior. */}
      {!reducedMotion && config.decorativeParticles ? (
        <DustMotes
          centerX={groundCenterX}
          centerZ={groundCenterZ}
          extentX={groundWidth * 0.9}
          extentZ={groundHeight * 0.9}
        />
      ) : null}
      {!reducedMotion && !forestLodge ? <DaylightDrift sunRef={sunRef} /> : null}
    </>
  );
}

/**
 * Keeps the depth-of-field focus locked on the followed agent by measuring
 * the camera-to-focus-point distance each frame.
 */
function FollowFocusUpdater({
  dofRef,
  focusPointRef,
}: {
  dofRef: MutableRefObject<DepthOfFieldEffect | null>;
  focusPointRef: MutableRefObject<THREE.Vector3>;
}) {
  useFrame(({ camera }) => {
    const dof = dofRef.current;
    if (!dof) return;
    const distance = camera.position.distanceTo(focusPointRef.current);
    dof.cocMaterial.worldFocusDistance = distance;
  });
  return null;
}

export function ScenePostFx({
  config,
  followActive,
  followFocusPointRef,
}: {
  config: GraphicsQualityConfig;
  followActive: boolean;
  followFocusPointRef: MutableRefObject<THREE.Vector3>;
}) {
  const dofRef = useRef<DepthOfFieldEffect | null>(null);
  const showDof = followActive && config.followDepthOfField;

  if (!config.postProcessing) return null;

  return (
    <>
      {showDof ? (
        <FollowFocusUpdater dofRef={dofRef} focusPointRef={followFocusPointRef} />
      ) : null}
      <EffectComposer multisampling={0}>
        {config.ambientOcclusion ? (
          <N8AO
            halfRes
            depthAwareUpsampling
            quality={config.aoQuality}
            aoRadius={0.5}
            distanceFalloff={0.8}
            intensity={2.4}
          />
        ) : (
          <></>
        )}
        {config.bloom ? (
          <Bloom
            mipmapBlur
            intensity={0.5}
            luminanceThreshold={1.05}
            luminanceSmoothing={0.25}
          />
        ) : (
          <></>
        )}
        {showDof ? (
          <DepthOfField
            ref={dofRef}
            worldFocusDistance={2.2}
            worldFocusRange={1.6}
            bokehScale={4}
            focalLength={0.06}
          />
        ) : (
          <></>
        )}
        <Vignette eskil={false} offset={0.26} darkness={0.55} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        {config.smaa ? <SMAA /> : <></>}
      </EffectComposer>
    </>
  );
}
