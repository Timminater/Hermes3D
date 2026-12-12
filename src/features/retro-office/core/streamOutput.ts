export type StreamOutputConfig = {
  fps: number;
  dpr: number;
  shadows: boolean;
  camera: "overview" | "orbit" | "speaker";
};

type OfficeSearchParams = Record<string, string | string[] | undefined>;

function boundedNumber(value: string | string[] | undefined, fallback: number, min: number, max: number) {
  if (typeof value !== "string" || !value.trim()) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

export function resolveStreamOutput(params: OfficeSearchParams): StreamOutputConfig | null {
  if (params.stream !== "1") return null;
  const camera = typeof params.camera === "string" ? params.camera.toLowerCase() : "";
  return {
    fps: Math.round(boundedNumber(params.fps, 30, 1, 60)),
    dpr: boundedNumber(params.dpr, 1, 0.5, 2),
    shadows: params.shadows !== "0",
    camera: camera === "orbit" || camera === "speaker" ? camera : "overview",
  };
}
