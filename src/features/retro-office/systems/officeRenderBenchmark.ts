import type { WebGLRenderer } from "three";
import type { GraphicsQuality } from "@/features/retro-office/core/graphicsQuality";

type Renderer = Pick<WebGLRenderer, "domElement" | "getContext" | "getRenderTarget" | "render">;
type RegisterFrameEffect = (callback: () => void) => () => void;

type Sample = {
  startedAt: number;
  lastRenderedAt: number | null;
  intervalsMs: number[];
  renderCount: number;
  contextLosses: number;
  visibilityChanges: number;
};

type OfficeRenderBenchmark = {
  read: () => {
    frames: number;
    preset: GraphicsQuality;
    agentCount: number;
    canvas: { width: number; height: number };
    renderer: { vendor: string; renderer: string; version: string };
    contextLost: boolean;
  };
  begin: () => void;
  finish: () => {
    elapsedMs: number;
    renderCount: number;
    medianFrameMs: number | null;
    contextLosses: number;
    visibilityChanges: number;
  };
};

declare global {
  interface Window {
    __hermes3dOfficeBenchmark?: OfficeRenderBenchmark;
  }
}

function median(samples: number[]): number | null {
  if (samples.length === 0) return null;
  const ordered = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid]! : (ordered[mid - 1]! + ordered[mid]!) / 2;
}

export function startOfficeRenderBenchmark({
  renderer,
  preset,
  agentCount,
  registerBeforeFrame,
  registerAfterFrame,
}: {
  renderer: Renderer;
  preset: GraphicsQuality;
  agentCount: number;
  registerBeforeFrame: RegisterFrameEffect;
  registerAfterFrame: RegisterFrameEffect;
}) {
  const { domElement: canvas, render: originalRender } = renderer;
  const gl = renderer.getContext();
  const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
  const metadata = {
    vendor: String(gl.getParameter(debugInfo?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR)),
    renderer: String(gl.getParameter(debugInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
    version: String(gl.getParameter(gl.VERSION)),
  };

  let frameInProgress = false;
  let renderedToCanvas = false;
  let frames = 0;
  let contextLosses = 0;
  let visibilityChanges = 0;
  let sample: Sample | null = null;

  const onContextLost = () => { contextLosses += 1; };
  const onVisibilityChange = () => { visibilityChanges += 1; };
  canvas.addEventListener("webglcontextlost", onContextLost);
  document.addEventListener("visibilitychange", onVisibilityChange);
  const removeBefore = registerBeforeFrame(() => {
    frameInProgress = true;
    renderedToCanvas = false;
  });
  const removeAfter = registerAfterFrame(() => {
    if (!frameInProgress) return;
    frameInProgress = false;
    if (!renderedToCanvas || gl.isContextLost()) return;
    frames += 1;
    if (!sample) return;
    const renderedAt = performance.now();
    if (sample.lastRenderedAt !== null) sample.intervalsMs.push(renderedAt - sample.lastRenderedAt);
    sample.lastRenderedAt = renderedAt;
    sample.renderCount += 1;
  });

  const measureRender: WebGLRenderer["render"] = function (this: WebGLRenderer, scene, camera) {
    const targetsCanvas = frameInProgress && renderer.getRenderTarget() === null;
    originalRender.call(this, scene, camera);
    if (targetsCanvas) renderedToCanvas = true;
  };
  renderer.render = measureRender;

  const benchmark: OfficeRenderBenchmark = {
    read: () => ({
      preset, agentCount, frames,
      canvas: { width: canvas.width, height: canvas.height },
      renderer: metadata,
      contextLost: gl.isContextLost(),
    }),
    begin: () => {
      if (gl.isContextLost() || document.hidden) throw new Error("The office canvas is unavailable or the page is hidden.");
      sample = {
        startedAt: performance.now(),
        lastRenderedAt: null,
        intervalsMs: [],
        renderCount: 0,
        contextLosses,
        visibilityChanges,
      };
    },
    finish: () => {
      if (!sample) throw new Error("Start an office render sample first.");
      const result = {
        elapsedMs: performance.now() - sample.startedAt,
        renderCount: sample.renderCount,
        medianFrameMs: median(sample.intervalsMs),
        contextLosses: contextLosses - sample.contextLosses,
        visibilityChanges: visibilityChanges - sample.visibilityChanges,
      };
      sample = null;
      return result;
    },
  };
  window.__hermes3dOfficeBenchmark = benchmark;

  return () => {
    removeBefore();
    removeAfter();
    canvas.removeEventListener("webglcontextlost", onContextLost);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (renderer.render === measureRender) renderer.render = originalRender;
    if (window.__hermes3dOfficeBenchmark === benchmark) delete window.__hermes3dOfficeBenchmark;
  };
}
