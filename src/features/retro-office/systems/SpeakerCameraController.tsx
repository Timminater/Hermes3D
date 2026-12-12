"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Vector3 } from "three";
import { toWorld } from "@/features/retro-office/core/geometry";
import { createSpeakerCameraDirector } from "@/features/retro-office/core/speakerCamera";
import type { RenderAgent } from "@/features/retro-office/core/types";
import type { CameraPreset } from "@/features/retro-office/systems/cameraLighting";

type OrbitController = {
  target: Vector3;
  update: () => void;
};

const SPEAKER_OFFSET = new Vector3(3.2, 4.2, 5);
const TARGET_EPSILON_SQUARED = 0.0004;
const SHOT_ATTRIBUTE = "data-office-camera-shot";

export function SpeakerCameraController({
  enabled,
  speakerId,
  blocked,
  reducedMotion,
  agentsRef,
  cameraTarget,
  manualRevisionRef,
  manualGestureRef,
  orbitRef,
  presetRef,
}: {
  enabled: boolean;
  speakerId: string | null;
  blocked: boolean;
  reducedMotion: boolean;
  agentsRef: RefObject<Map<string, RenderAgent>>;
  cameraTarget: [number, number, number];
  manualRevisionRef: RefObject<number>;
  manualGestureRef: RefObject<boolean>;
  orbitRef?: RefObject<OrbitController | null>;
  presetRef?: RefObject<CameraPreset | null>;
}) {
  const { gl } = useThree();
  const [director] = useState(createSpeakerCameraDirector);
  const saved = useRef<{ position: Vector3; target: Vector3 } | null>(null);
  const position = useRef(new Vector3());
  const target = useRef(new Vector3());
  const look = useRef(new Vector3());
  const aimedAgent = useRef<string | null>(null);
  const returned = useRef(false);

  useEffect(() => {
    const canvas = gl.domElement;
    return () => canvas.removeAttribute(SHOT_ATTRIBUTE);
  }, [gl]);

  useFrame(({ camera }, delta) => {
    const orbit = orbitRef?.current;
    // Let the initial camera preset settle before capturing a view.
    if (!blocked && !saved.current && (presetRef?.current || (orbitRef && !orbit))) return;
    const activeSpeaker = enabled && speakerId && agentsRef.current.has(speakerId) ? speakerId : null;
    const shot = director({
      speakerId: activeSpeaker,
      enabled,
      now: performance.now(),
      blocked: blocked || manualGestureRef.current || Boolean(presetRef?.current),
      manualRevision: manualRevisionRef.current,
      returned: returned.current,
    });
    if (shot.kind === "idle" || shot.kind === "release") {
      if (gl.domElement.hasAttribute(SHOT_ATTRIBUTE)) gl.domElement.removeAttribute(SHOT_ATTRIBUTE);
      saved.current = null;
      aimedAgent.current = null;
      returned.current = false;
      return;
    }

    if (!saved.current) {
      const currentTarget = orbit?.target.clone() ?? new Vector3(...cameraTarget);
      saved.current = { position: camera.position.clone(), target: currentTarget };
      look.current.copy(currentTarget);
    }
    if (shot.kind === "speaker") {
      const agent = agentsRef.current.get(shot.agentId);
      returned.current = false;
      if (!agent) return;
      if (!reducedMotion || aimedAgent.current !== shot.agentId) {
        const [x, , z] = toWorld(agent.x, agent.y);
        target.current.set(x, 0.8, z);
        position.current.copy(target.current).add(SPEAKER_OFFSET);
      }
      aimedAgent.current = shot.agentId;
    } else {
      target.current.copy(saved.current.target);
      position.current.copy(saved.current.position);
      aimedAgent.current = null;
    }

    if (gl.domElement.getAttribute(SHOT_ATTRIBUTE) !== shot.kind) {
      gl.domElement.setAttribute(SHOT_ATTRIBUTE, shot.kind);
    }
    const blend = reducedMotion ? 1 : 1 - Math.exp(-7 * Math.max(0, Math.min(0.1, delta)));
    camera.position.lerp(position.current, blend);
    if (orbit) {
      orbit.target.lerp(target.current, blend);
      orbit.update();
    } else {
      look.current.lerp(target.current, blend);
      camera.lookAt(look.current);
    }
    if (shot.kind === "return" &&
      camera.position.distanceToSquared(position.current) < TARGET_EPSILON_SQUARED) {
      camera.position.copy(position.current);
      if (orbit) {
        orbit.target.copy(target.current);
        orbit.update();
      } else {
        look.current.copy(target.current);
        camera.lookAt(look.current);
      }
      returned.current = true;
    }
  });

  return null;
}
