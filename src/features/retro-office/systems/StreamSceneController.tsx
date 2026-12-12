"use client";

import { useEffect, useMemo, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3 } from "three";
import type { StreamOutputConfig } from "@/features/retro-office/core/streamOutput";
import { startStreamFrameClock } from "@/features/retro-office/systems/streamFrameClock";

export function StreamSceneController({
  config,
  target,
  position,
}: {
  config: StreamOutputConfig;
  target: [number, number, number];
  position: [number, number, number];
}) {
  const { gl, advance, clock, setEvents } = useThree();
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const { fps, dpr, camera: mode } = config;
  const center = useMemo(() => new Vector3(...target), [target]);
  const cameraOffset = useMemo(() => new Vector3(...position).sub(center), [center, position]);

  useEffect(() => {
    setEvents({ enabled: false });
    return startStreamFrameClock({
      renderer: gl,
      advance,
      fps,
      dpr,
      elapsedSeconds: clock.elapsedTime,
      onError: (error) => setFailure({ error }),
    });
  }, [advance, clock, dpr, fps, gl, setEvents]);

  useFrame(({ camera, clock }) => {
    if (mode !== "orbit") return;
    const angle = clock.elapsedTime * 2 * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    camera.position.set(
      center.x + cameraOffset.x * cos - cameraOffset.z * sin,
      center.y + cameraOffset.y,
      center.z + cameraOffset.x * sin + cameraOffset.z * cos,
    );
    camera.lookAt(center);
  });
  if (failure) throw failure.error;
  return null;
}
