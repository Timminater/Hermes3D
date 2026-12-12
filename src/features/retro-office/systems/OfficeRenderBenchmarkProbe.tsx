"use client";

import { addAfterEffect, addEffect, useThree } from "@react-three/fiber";
import { useEffect } from "react";
import type { GraphicsQuality } from "@/features/retro-office/core/graphicsQuality";
import { startOfficeRenderBenchmark } from "./officeRenderBenchmark";

export function OfficeRenderBenchmarkProbe({ preset, agentCount }: { preset: GraphicsQuality; agentCount: number }) {
  const renderer = useThree((state) => state.gl);
  useEffect(() => startOfficeRenderBenchmark({
    renderer,
    preset,
    agentCount,
    registerBeforeFrame: addEffect,
    registerAfterFrame: addAfterEffect,
  }), [agentCount, preset, renderer]);
  return null;
}
