import type { WebGLRenderer } from "three";

export type StreamFrameStatus = {
  fps: number;
  dpr: number;
  frames: number;
  startedAt: number;
  state: "running" | "paused" | "context-lost" | "failed";
};

declare global {
  interface Window {
    __hermes3dStream?: StreamFrameStatus;
  }
}

export function startStreamFrameClock({
  renderer,
  advance,
  fps,
  dpr,
  elapsedSeconds = 0,
  onError,
}: {
  renderer: Pick<WebGLRenderer, "domElement" | "getContext" | "getRenderTarget" | "render">;
  advance: (elapsedSeconds: number, runGlobalEffects: boolean) => void;
  fps: number;
  dpr: number;
  elapsedSeconds?: number;
  onError: (error: unknown) => void;
}) {
  const frameInterval = 1000 / fps;
  const context = renderer.getContext();
  const canvas = renderer.domElement;
  const status: StreamFrameStatus = { fps, dpr, frames: 0, startedAt: Date.now(), state: "paused" };
  const originalRender = renderer.render;
  let advancing = false;
  let presented = false;
  let contextLost = context.isContextLost();
  let pageHidden = false;
  let pageFrozen = false;
  let manuallyPaused = false;
  let timer: number | undefined;
  let previousFrameAt: number | undefined;

  const render: WebGLRenderer["render"] = function (this: WebGLRenderer, scene, camera) {
    const rendersToCanvas = advancing && renderer.getRenderTarget() === null;
    originalRender.call(this, scene, camera);
    if (rendersToCanvas && !context.isContextLost()) presented = true;
  };
  renderer.render = render;
  window.__hermes3dStream = status;

  const schedule = (delay: number) => {
    timer = window.setTimeout(tick, Math.ceil(delay));
  };
  function tick() {
    timer = undefined;
    sync();
    if (status.state !== "running") return;

    const startedAt = performance.now();
    const sincePrevious = previousFrameAt === undefined ? frameInterval : startedAt - previousFrameAt;
    if (sincePrevious < frameInterval) {
      schedule(frameInterval - sincePrevious);
      return;
    }
    previousFrameAt = startedAt;
    // Fiber's manual clock takes elapsed seconds. Cap delayed work to one scene step.
    elapsedSeconds += frameInterval / 1000;
    presented = false;
    advancing = true;
    try {
      advance(elapsedSeconds, false);
      if (presented && !context.isContextLost()) status.frames += 1;
    } catch (error) {
      status.state = "failed";
      onError(error);
      return;
    } finally {
      advancing = false;
    }
    sync();
    if (status.state === "running") schedule(Math.max(0, frameInterval - (performance.now() - startedAt)));
  }

  function sync() {
    if (status.state === "failed") return;
    const next = contextLost || context.isContextLost()
      ? "context-lost"
      : pageHidden || pageFrozen || manuallyPaused || document.hidden ? "paused" : "running";
    if (next === status.state) return;
    status.state = next;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    if (next === "running") schedule(0);
  }

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    sync();
  };
  const handleContextRestored = () => {
    contextLost = false;
    sync();
  };
  const hidePage = () => {
    pageHidden = true;
    sync();
  };
  const showPage = () => {
    pageHidden = false;
    sync();
  };
  const freezePage = () => {
    pageFrozen = true;
    sync();
  };
  const resumePage = () => {
    pageFrozen = false;
    sync();
  };
  const togglePause = (event: KeyboardEvent) => {
    if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    manuallyPaused = !manuallyPaused;
    sync();
  };

  canvas.addEventListener("webglcontextlost", handleContextLost);
  canvas.addEventListener("webglcontextrestored", handleContextRestored);
  document.addEventListener("visibilitychange", sync);
  document.addEventListener("freeze", freezePage);
  document.addEventListener("resume", resumePage);
  window.addEventListener("pagehide", hidePage);
  window.addEventListener("pageshow", showPage);
  window.addEventListener("keydown", togglePause);
  sync();
  return () => {
    if (timer !== undefined) window.clearTimeout(timer);
    canvas.removeEventListener("webglcontextlost", handleContextLost);
    canvas.removeEventListener("webglcontextrestored", handleContextRestored);
    document.removeEventListener("visibilitychange", sync);
    document.removeEventListener("freeze", freezePage);
    document.removeEventListener("resume", resumePage);
    window.removeEventListener("pagehide", hidePage);
    window.removeEventListener("pageshow", showPage);
    window.removeEventListener("keydown", togglePause);
    if (renderer.render === render) renderer.render = originalRender;
    if (window.__hermes3dStream === status) delete window.__hermes3dStream;
  };
}
