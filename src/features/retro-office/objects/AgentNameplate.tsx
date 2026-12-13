import { Billboard, Text } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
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

type Plate = {
  anchor: THREE.Group;
  label: THREE.Group;
  background: THREE.Mesh;
  role: THREE.Group | null;
  roleBackground: THREE.Mesh | null;
  row: number;
  bounds: NameplateBounds;
};

const NameplateContext = createContext<RefObject<Set<Plate>> | null>(null);

export function AgentNameplateLayout({ children }: { children: ReactNode }) {
  const platesRef = useRef(new Set<Plate>());
  const cameraPoint = useMemo(() => new THREE.Vector3(), []);
  const placedRef = useRef<NameplateBounds[]>([]);

  useFrame(({ camera, size }) => {
    const plates = platesRef.current;
    if (size.height <= 0 || !plates.size) return;
    camera.updateWorldMatrix(true, false);
    const placed = placedRef.current;
    placed.length = 0;

    // CSS pixels keep the label size independent of adaptive 3D resolution.
    const pixelFactor = size.height * camera.projectionMatrix.elements[5] * AGENT_SCALE / 2;
    for (const { anchor, label, background, role, roleBackground, row, bounds } of plates) {
      anchor.getWorldPosition(cameraPoint).applyMatrix4(camera.matrixWorldInverse);
      const depth = camera instanceof THREE.PerspectiveCamera ? -cameraPoint.z : 1;
      if (depth <= 0) {
        label.visible = false;
        continue;
      }

      const pixelsPerUnit = pixelFactor / depth;
      const fontPixels = NAMEPLATE_FONT_SIZE * pixelsPerUnit;
      const scale = THREE.MathUtils.clamp(fontPixels, MIN_NAMEPLATE_FONT_PX, MAX_NAMEPLATE_FONT_PX) / fontPixels;
      label.scale.setScalar(scale);
      // Enlarge upwards to leave the head visible. Huddle seats start on
      // separate rows, as their agents deliberately sit close together.
      const offset = NAMEPLATE_LINE_HEIGHT * (Math.max(0, scale - 1) / 2 + scale * 1.15 * row);
      label.position.y = offset;
      const showRole = NAMEPLATE_ROLE_FONT_SIZE * pixelsPerUnit >= MIN_NAMEPLATE_ROLE_PX;
      if (role) role.visible = showRole;

      cameraPoint.applyMatrix4(camera.projectionMatrix);
      const x = (1 + cameraPoint.x) * size.width / 2;
      const y = (1 - cameraPoint.y) * size.height / 2 - offset * pixelsPerUnit;
      const halfWidth = Math.max(background.scale.x, showRole ? roleBackground?.scale.x ?? 0 : 0) * scale * pixelsPerUnit / 2;
      const halfHeight = NAMEPLATE_LINE_HEIGHT * scale * pixelsPerUnit / 2;
      bounds.left = x - halfWidth;
      bounds.right = x + halfWidth;
      bounds.top = y - halfHeight;
      bounds.bottom = y + halfHeight + (showRole && role ? NAMEPLATE_ROLE_HEIGHT * scale * pixelsPerUnit : 0);
      if (bounds.right <= 0 || bounds.left >= size.width || bounds.bottom <= 0 || bounds.top >= size.height) {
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

  return <NameplateContext.Provider value={platesRef}>{children}</NameplateContext.Provider>;
}

export function AgentNameplate({
  name,
  subtitle,
  color,
  huddleSeatIndex,
  statusDotMatRef,
}: {
  name: string;
  subtitle?: string | null;
  color: string;
  huddleSeatIndex: number | null;
  statusDotMatRef: RefObject<THREE.MeshBasicMaterial | null>;
}) {
  const platesRef = useContext(NameplateContext);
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
    const plates = platesRef?.current;
    if (!plates || !nameplateAnchorRef.current || !nameplateRef.current || !nameplateBackgroundRef.current) return;
    const plate: Plate = {
      anchor: nameplateAnchorRef.current,
      label: nameplateRef.current,
      background: nameplateBackgroundRef.current,
      role: nameplateRoleRef.current,
      roleBackground: nameplateRoleBackgroundRef.current,
      row: (huddleSeatIndex ?? 0) % 4,
      bounds: { left: 0, right: 0, top: 0, bottom: 0 },
    };
    plates.add(plate);
    return () => { plates.delete(plate); };
  }, [huddleSeatIndex, nameplateText, platesRef, subtitleText]);

  if (!nameplateText) return null;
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
