"use client";

import { t } from "@/i18n";
import { memo, useEffect, useMemo } from "react";
import { CanvasTexture, SRGBColorSpace } from "three";
import { SCALE } from "@/features/retro-office/core/constants";
import {
  COURTYARD_PLANTERS,
  COURTYARD_POOL,
  COURTYARD_WALLS,
  COURTYARD_ZONES,
  type CourtyardRect,
} from "@/features/retro-office/core/courtyardLayout";
import { toWorld } from "@/features/retro-office/core/geometry";

const PALETTES = {
  classic: {
    base: "#807568", wall: "#ddc8ad", cap: "#44524d",
    work: "#ab8668", workLine: "#765b48", lounge: "#caaa86",
    loungeInset: "#36675f", gym: "#414c50", gymAccent: "#ddad61",
    lawn: "#687942", deck: "#ae9272", deckLine: "#78664e",
    route: "#c8bfaa", coping: "#f0e2c6",
  },
  lodge: {
    base: "#695a44", wall: "#a9aa88", cap: "#603e2a",
    work: "#876141", workLine: "#624331", lounge: "#a67e56",
    loungeInset: "#5b6440", gym: "#464740", gymAccent: "#cba461",
    lawn: "#536940", deck: "#896b4c", deckLine: "#654b36",
    route: "#b8a689", coping: "#ddcfaa",
  },
};

function Slab({
  rect,
  height,
  color,
  base = 0,
  shadow = false,
}: {
  rect: CourtyardRect;
  height: number;
  color: string;
  base?: number;
  shadow?: boolean;
}) {
  const [x, , z] = toWorld(rect.x + rect.w / 2, rect.y + rect.h / 2);
  return (
    <mesh position={[x, base + height / 2, z]} castShadow={shadow} receiveShadow>
      <boxGeometry args={[rect.w * SCALE, height, rect.h * SCALE]} />
      <meshStandardMaterial color={color} roughness={0.88} />
    </mesh>
  );
}

function ZoneSign({ text, x, y, color }: { text: string; x: number; y: number; color: string }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = color;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#f4ead8";
      context.font = "600 56px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(text, 256, 66);
    }
    const result = new CanvasTexture(canvas);
    result.colorSpace = SRGBColorSpace;
    return result;
  }, [text, color]);
  useEffect(() => () => texture.dispose(), [texture]);
  const [wx, , wz] = toWorld(x, y);
  return (
    <mesh position={[wx, 0.028, wz]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[2.1, 0.525]} />
      <meshBasicMaterial map={texture} />
    </mesh>
  );
}

function GardenPlanter({ rect, color }: { rect: CourtyardRect; color: string }) {
  const [x, , z] = toWorld(rect.x + rect.w / 2, rect.y + rect.h / 2);
  const plants = Math.ceil(rect.h / 40);
  return (
    <group>
      <Slab rect={rect} height={0.24} color={color} shadow />
      <group position={[x, 0.24, z]}>
        {Array.from({ length: plants }, (_, index) => {
          const offset = ((index + 0.5) / plants - 0.5) * rect.h * SCALE;
          return (
            <group key={index} position={[0, 0, offset]}>
              <mesh position={[0, 0.14, 0]} castShadow>
                <icosahedronGeometry args={[0.26, 1]} />
                <meshStandardMaterial color={index % 2 ? "#729352" : "#54753a"} roughness={1} />
              </mesh>
              <mesh position={[0.09, 0.25, 0.09]} castShadow>
                <icosahedronGeometry args={[0.15, 1]} />
                <meshStandardMaterial color={index % 2 ? "#aebb62" : "#769f6e"} roughness={1} />
              </mesh>
            </group>
          );
        })}
      </group>
    </group>
  );
}

function Pool({ coping }: { coping: string }) {
  const { x, y, w, h } = COURTYARD_POOL;
  const [wx, , wz] = toWorld(x + w / 2, y + h / 2);
  const rim = 9;
  return (
    <group name="Courtyard pool">
      <Slab rect={COURTYARD_POOL} height={0.04} base={0.012} color="#217284" />
      {[
        { x, y, w, h: rim },
        { x, y: y + h - rim, w, h: rim },
        { x, y: y + rim, w: rim, h: h - rim * 2 },
        { x: x + w - rim, y: y + rim, w: rim, h: h - rim * 2 },
      ].map((rect) => (
        <Slab key={`${rect.x}:${rect.y}`} rect={rect} height={0.2} color={coping} shadow />
      ))}
      <mesh position={[wx, 0.082, wz]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[(w - rim * 2) * SCALE, (h - rim * 2) * SCALE]} />
        <meshPhysicalMaterial color="#389ab1" roughness={0.32} metalness={0.12} clearcoat={0.55} />
      </mesh>
      {Array.from({ length: 10 }, (_, index) => (
        <Slab key={index} rect={{ x: x + 23 + index * 25, y: y + 18, w: 1.2, h: h - 36 }}
          height={0.001} base={0.083} color="#529eac" />
      ))}
      {[0, 1, 2].map((step) => (
        <Slab key={step} rect={{ x: x + rim + step * 9, y: y + h / 2 - 25, w: 9, h: 50 }}
          height={0.035} base={0.16 - step * 0.025} color="#8bbec5" />
      ))}
      <mesh position={[wx + 1.07, 0.13, wz - 0.32]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
        <torusGeometry args={[0.28, 0.07, 8, 24]} />
        <meshStandardMaterial color="#f0ce84" roughness={0.64} />
      </mesh>
    </group>
  );
}

export const CourtyardScene = memo(function CourtyardScene({ forestLodge }: { forestLodge: boolean }) {
  const palette = forestLodge ? PALETTES.lodge : PALETTES.classic;
  const { work, lounge, gym, garden } = COURTYARD_ZONES;
  return (
    <group name="Courtyard office">
      <Slab rect={{ x: 8, y: 8, w: 1784, h: 700 }} height={0.32} base={-0.321} color={palette.base} />
      <Slab rect={work} height={0.02} base={-0.019} color={palette.work} />
      {Array.from({ length: 18 }, (_, index) => (
        <Slab key={index} rect={{ x: work.x, y: 41 + index * 35, w: work.w, h: 1 }}
          height={0.001} base={0.002} color={palette.workLine} />
      ))}
      <Slab rect={lounge} height={0.02} base={-0.019} color={palette.lounge} />
      <Slab rect={{ x: 797, y: 150, w: 210, h: 158 }} height={0.009} color={palette.loungeInset} />
      <Slab rect={{ x: 801, y: 154, w: 202, h: 150 }} height={0.001} base={0.009} color="#507c66" />
      <Slab rect={gym} height={0.02} base={-0.019} color={palette.gym} />
      {Array.from({ length: 4 }, (_, index) => (
        <Slab key={index} rect={{ x: 1235 + index * 121, y: 62, w: 2, h: 165 }}
          height={0.001} base={0.005} color={palette.gymAccent} />
      ))}
      <Slab rect={garden} height={0.02} base={-0.019} color={palette.lawn} />
      <Slab rect={{ x: 1340, y: 380, w: 386, h: 299 }} height={0.013} color={palette.deck} />
      {Array.from({ length: 10 }, (_, index) => (
        <Slab key={index} rect={{ x: 1340, y: 394 + index * 28, w: 386, h: 1.3 }}
          height={0.001} base={0.014} color={palette.deckLine} />
      ))}
      <Slab rect={{ x: 35, y: 638, w: 1691, h: 39 }} height={0.004} base={0.019} color={palette.route} />
      <Slab rect={{ x: 1310, y: 358, w: 30, h: 319 }} height={0.008} base={0.012} color={palette.route} />
      {COURTYARD_WALLS.map(({ height, ...rect }) => (
        <group key={`${rect.x}:${rect.y}`}>
          <Slab rect={rect} height={height} color={palette.wall} shadow />
          <Slab rect={rect} height={0.045} base={height} color={palette.cap} />
        </group>
      ))}
      {COURTYARD_PLANTERS.map((rect) => (
        <GardenPlanter key={`${rect.x}:${rect.y}`} rect={rect} color={palette.cap} />
      ))}
      <Pool coping={palette.coping} />
      <ZoneSign text={t("WORK")} x={383} y={657} color={palette.cap} />
      <ZoneSign text={t("LOUNGE")} x={977} y={657} color="#366358" />
      <ZoneSign text={t("GYM")} x={1580} y={307} color="#465051" />
      <ZoneSign text={t("GARDEN")} x={1550} y={657} color="#566c41" />
    </group>
  );
});
