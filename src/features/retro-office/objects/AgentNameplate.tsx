import { Billboard, Html, Text } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { AGENT_SCALE } from "@/features/retro-office/core/constants";
import { placeNameplate, type NameplateBounds } from "@/features/retro-office/core/nameplateLayout";

const MAX_NAMEPLATE_TEXT_LENGTH = 10;
const MAX_SUBTITLE_TEXT_LENGTH = 20;
const NAMEPLATE_FONT_SIZE = 0.16;
const NAMEPLATE_ROLE_FONT_SIZE = 0.108;
const MIN_NAMEPLATE_FONT_PX = 15;
const MAX_NAMEPLATE_FONT_PX = 24;
const MIN_NAMEPLATE_ROLE_PX = 12;
const NAMEPLATE_LINE_HEIGHT = 0.23;
const NAMEPLATE_MIN_WIDTH = 0.46;

const formatAgentNameplateText = (value: string): string => {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (normalized.length <= MAX_NAMEPLATE_TEXT_LENGTH) return normalized;
  const [firstName] = normalized.split(" ");
  const characters = Array.from(firstName || normalized);
  return characters.length <= MAX_NAMEPLATE_TEXT_LENGTH
    ? characters.join("")
    : `${characters.slice(0, MAX_NAMEPLATE_TEXT_LENGTH - 1).join("")}…`;
};

/**
 * Compress a role description to one short nameplate line.
 *
 * Agent roles arrive as full sentences ("technical planner and business
 * systems analyst for Smartways. Converts Jira tickets into…"); rendered raw
 * they wrap into a wall of text above every agent. Keep the first clause,
 * clamped at a word boundary, so the plate stays a single line.
 */
export const formatAgentSubtitleText = (value: string): string => {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  const clause =
    normalized.split(/(?:\.\s+|\s+[—–]\s+)/)[0]?.replace(/[.;\s]+$/, "") ||
    normalized;
  if (clause.length <= MAX_SUBTITLE_TEXT_LENGTH) return clause;
  const cut = clause.slice(0, MAX_SUBTITLE_TEXT_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  const head = (lastSpace > 8 ? cut.slice(0, lastSpace) : cut).replace(
    /[\s,;:]+$/,
    "",
  );
  return `${head}…`;
};

const NAMEPLATE_ROLE_HEIGHT = 0.162;
const AVATAR_HEIGHT = 0.79;

type Plate = {
  anchor: THREE.Group;
  row: number;
  bounds: NameplateBounds;
} & (
  | { kind: "canvas"; label: THREE.Group; background: THREE.Mesh; role: THREE.Group | null; roleBackground: THREE.Mesh | null }
  | { kind: "html"; label: HTMLDivElement; role: HTMLDivElement | null; width: number; height: number }
);

type NameplateContextValue = { platesRef: RefObject<Set<Plate>>; capture: boolean };
const NameplateContext = createContext<NameplateContextValue | null>(null);

export function AgentNameplateLayout({ children, capture }: { children: ReactNode; capture: boolean }) {
  const platesRef = useRef(new Set<Plate>());
  const cameraPoint = useMemo(() => new THREE.Vector3(), []);
  const placedRef = useRef<NameplateBounds[]>([]);
  const context = useMemo(() => ({ platesRef, capture }), [capture]);

  useFrame(({ camera, size }) => {
    const plates = platesRef.current;
    if (size.height <= 0 || !plates.size) return;
    camera.updateWorldMatrix(true, false);
    const placed = placedRef.current;
    placed.length = 0;

    // CSS pixels keep the label size independent of adaptive 3D resolution.
    const pixelFactor = size.height * camera.projectionMatrix.elements[5] * AGENT_SCALE / 2;
    for (const plate of plates) {
      const { anchor, row, bounds } = plate;
      anchor.getWorldPosition(cameraPoint).applyMatrix4(camera.matrixWorldInverse);
      const depth = camera instanceof THREE.PerspectiveCamera ? -cameraPoint.z : 1;
      if (depth <= 0) {
        if (plate.kind === "html") plate.label.style.visibility = "hidden";
        else plate.label.visible = false;
        continue;
      }

      const pixelsPerUnit = pixelFactor / depth;
      const fontPixels = NAMEPLATE_FONT_SIZE * pixelsPerUnit;
      const showRole = NAMEPLATE_ROLE_FONT_SIZE * pixelsPerUnit >= MIN_NAMEPLATE_ROLE_PX;
      cameraPoint.applyMatrix4(camera.projectionMatrix);
      const x = (1 + cameraPoint.x) * size.width / 2;
      const y = (1 - cameraPoint.y) * size.height / 2;

      if (plate.kind === "html") {
        const avatarPixels = AVATAR_HEIGHT * pixelsPerUnit;
        const closeUp = avatarPixels >= 32;
        const fontSize = avatarPixels >= 54 ? "22px" : closeUp ? "19px" : "15px";
        if (plate.label.style.fontSize !== fontSize) plate.label.style.fontSize = fontSize;
        const roleDisplay = closeUp ? "" : "none";
        if (plate.role && plate.role.style.display !== roleDisplay) plate.role.style.display = roleDisplay;
        const offset = row * (plate.height + 3);
        bounds.left = x - plate.width / 2;
        bounds.right = x + plate.width / 2;
        bounds.bottom = y - offset;
        bounds.top = bounds.bottom - plate.height;
        const lift = plate.width && plate.height && intersectsViewport(bounds, size)
          ? placeNameplate(bounds, placed, plate.height * 4)
          : null;
        plate.label.style.visibility = lift === null ? "hidden" : "visible";
        if (lift !== null) {
          plate.label.style.top = `${-Math.round(offset + lift)}px`;
          placed.push(bounds);
        }
        continue;
      }

      // Streams capture the WebGL canvas. Keep their labels in the scene.
      const { label, background, role, roleBackground } = plate;
      const scale = THREE.MathUtils.clamp(fontPixels, MIN_NAMEPLATE_FONT_PX, MAX_NAMEPLATE_FONT_PX) / fontPixels;
      label.scale.setScalar(scale);
      if (role) role.visible = showRole;
      const offset = NAMEPLATE_LINE_HEIGHT * (Math.max(0, scale - 1) / 2 + scale * 1.15 * row);
      label.position.y = offset;
      const halfWidth = Math.max(background.scale.x, showRole ? roleBackground?.scale.x ?? 0 : 0) * scale * pixelsPerUnit / 2;
      const halfHeight = NAMEPLATE_LINE_HEIGHT * scale * pixelsPerUnit / 2;
      bounds.left = x - halfWidth;
      bounds.right = x + halfWidth;
      bounds.top = y - offset * pixelsPerUnit - halfHeight;
      bounds.bottom = bounds.top + halfHeight * 2 + (showRole && role ? NAMEPLATE_ROLE_HEIGHT * scale * pixelsPerUnit : 0);
      if (!intersectsViewport(bounds, size)) {
        label.visible = false;
        continue;
      }

      const lift = placeNameplate(bounds, placed, halfHeight * 8);
      label.visible = lift !== null;
      if (lift === null) continue;
      label.position.y += lift / pixelsPerUnit;
      placed.push(bounds);
    }
  });

  return <NameplateContext.Provider value={context}>{children}</NameplateContext.Provider>;
}

function intersectsViewport(bounds: NameplateBounds, size: { width: number; height: number }) {
  return bounds.right > 0 && bounds.left < size.width && bounds.bottom > 0 && bounds.top < size.height;
}

export function AgentNameplate({
  name,
  subtitle,
  color,
  huddleSeatIndex,
  statusDotMatRef,
  statusDotRef,
}: {
  name: string;
  subtitle?: string | null;
  color: string;
  huddleSeatIndex: number | null;
  statusDotMatRef: RefObject<THREE.MeshBasicMaterial | null>;
  statusDotRef: RefObject<HTMLSpanElement | null>;
}) {
  const layout = useContext(NameplateContext);
  const capture = layout?.capture ?? false;
  const htmlRoleRef = useRef<HTMLDivElement>(null);
  const nameplateAnchorRef = useRef<THREE.Group>(null);
  const nameplateRef = useRef<THREE.Group>(null);
  const nameplateBackgroundRef = useRef<THREE.Mesh>(null);
  const nameplateDotRef = useRef<THREE.Mesh>(null);
  const nameplateAccentRef = useRef<THREE.Mesh>(null);
  const nameplateRoleRef = useRef<THREE.Group>(null);
  const nameplateRoleBackgroundRef = useRef<THREE.Mesh>(null);
  const nameplateText = formatAgentNameplateText(name);
  const inHuddle = huddleSeatIndex !== null;
  const subtitleText =
    !inHuddle && typeof subtitle === "string"
      ? formatAgentSubtitleText(subtitle)
      : "";

  useLayoutEffect(() => {
    const plates = layout?.platesRef.current;
    const anchor = nameplateAnchorRef.current;
    if (!plates || !anchor || !capture || !nameplateRef.current || !nameplateBackgroundRef.current) return;
    const plate: Plate = {
      kind: "canvas",
      anchor,
      label: nameplateRef.current,
      background: nameplateBackgroundRef.current,
      role: nameplateRoleRef.current,
      roleBackground: nameplateRoleBackgroundRef.current,
      row: (huddleSeatIndex ?? 0) % 4,
      bounds: { left: 0, right: 0, top: 0, bottom: 0 },
    };
    plates.add(plate);
    return () => { plates.delete(plate); };
  }, [capture, huddleSeatIndex, layout, nameplateText, subtitleText]);

  // Html mounts a separate DOM root. Register the label after its DOM ref
  // attaches, and keep measurements out of the 3D frame loop.
  const registerHtmlLabel = useCallback((label: HTMLDivElement | null) => {
    const plates = layout?.platesRef.current;
    const anchor = nameplateAnchorRef.current;
    if (!label || !plates || !anchor) return;
    const plate: Plate = {
      kind: "html",
      anchor,
      label,
      get role() { return htmlRoleRef.current; },
      row: (huddleSeatIndex ?? 0) % 4,
      width: label.offsetWidth,
      height: label.offsetHeight,
      bounds: { left: 0, right: 0, top: 0, bottom: 0 },
    };
    const observer = new ResizeObserver(() => {
      plate.width = label.offsetWidth;
      plate.height = label.offsetHeight;
    });
    observer.observe(label);
    plates.add(plate);
    return () => {
      observer.disconnect();
      plates.delete(plate);
    };
  }, [huddleSeatIndex, layout]);

  if (!nameplateText) return null;
  if (!capture) {
    return (
      <group ref={nameplateAnchorRef} position={[0, 0.97, 0]}>
        <Html wrapperClass="pointer-events-none" zIndexRange={[9, 9]} style={{ pointerEvents: "none" }}>
          <div
            ref={registerHtmlLabel}
            data-agent-nameplate
            className="relative w-max select-none font-sans text-white"
            style={{ transform: "translate(-50%, -100%)", visibility: "hidden" }}
          >
            <div
              className="flex items-center justify-between gap-1.5 rounded border border-white/35 border-l-[3px] bg-[#101722] px-1.5 py-0.5 font-semibold leading-tight shadow"
              style={{ borderLeftColor: color }}
            >
              <span>{nameplateText}</span>
              <span ref={statusDotRef} className="size-1.5 shrink-0 rounded-full bg-amber-400" />
            </div>
            {subtitleText ? (
              <div
                ref={htmlRoleRef}
                className="mx-auto w-max rounded-b bg-[#182436] px-1.5 py-0.5 text-center text-xs leading-tight text-[#e0ecff]"
                style={{ display: "none" }}
              >
                {subtitleText}
              </div>
            ) : null}
          </div>
        </Html>
      </group>
    );
  }
  return (
    <Billboard ref={nameplateAnchorRef} position={[0, 1.14, 0]}>
      <group ref={nameplateRef} name="Agent nameplate">
        <mesh ref={nameplateBackgroundRef} position={[0, 0, -0.001]}>
          <planeGeometry args={[1, NAMEPLATE_LINE_HEIGHT]} />
          <meshBasicMaterial color="#101722" toneMapped={false} />
        </mesh>
        <mesh ref={nameplateAccentRef}>
          <planeGeometry args={[0.024, NAMEPLATE_LINE_HEIGHT]} />
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
        <mesh ref={nameplateDotRef}>
          <circleGeometry args={[0.036, 14]} />
          <meshBasicMaterial ref={statusDotMatRef} color="#ef4444" toneMapped={false} />
        </mesh>
        <Text
          position={[-0.035, 0, 0.001]}
          fontSize={NAMEPLATE_FONT_SIZE}
          color="#ffffff"
          strokeWidth="4%"
          strokeColor="#ffffff"
          anchorX="center"
          anchorY="middle"
          whiteSpace="nowrap"
          material-toneMapped={false}
          onSync={({ textRenderInfo }) => {
            if (!textRenderInfo) return;
            const [left, , right] = textRenderInfo.blockBounds;
            const width = Math.max(NAMEPLATE_MIN_WIDTH, right - left + 0.25);
            if (nameplateBackgroundRef.current) nameplateBackgroundRef.current.scale.x = width;
            if (nameplateDotRef.current) nameplateDotRef.current.position.x = width / 2 - 0.068;
            if (nameplateAccentRef.current) nameplateAccentRef.current.position.x = (0.024 - width) / 2;
          }}
        >
          {nameplateText}
        </Text>
        {subtitleText ? (
          <group ref={nameplateRoleRef} position={[0, -(NAMEPLATE_LINE_HEIGHT + NAMEPLATE_ROLE_HEIGHT) / 2, 0]}>
            <mesh ref={nameplateRoleBackgroundRef} position={[0, 0, -0.001]}>
              <planeGeometry args={[1, NAMEPLATE_ROLE_HEIGHT]} />
              <meshBasicMaterial color="#182436" toneMapped={false} />
            </mesh>
            <Text
              fontSize={NAMEPLATE_ROLE_FONT_SIZE}
              color="#e0ecff"
              anchorX="center"
              anchorY="middle"
              whiteSpace="nowrap"
              material-toneMapped={false}
              onSync={({ textRenderInfo }) => {
                if (!textRenderInfo || !nameplateRoleBackgroundRef.current) return;
                const [left, , right] = textRenderInfo.blockBounds;
                nameplateRoleBackgroundRef.current.scale.x = right - left + 0.16;
              }}
            >
              {subtitleText}
            </Text>
          </group>
        ) : null}
      </group>
    </Billboard>
  );
}
