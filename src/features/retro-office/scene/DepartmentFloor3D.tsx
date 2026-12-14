"use client";

import { Canvas, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import { Suspense, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { t } from "@/i18n";
import type { DepartmentFloorView } from "@/features/office/organization/departmentFloorViews";
import { useOfficeTheme } from "@/features/office/hooks/useOfficeTheme";
import { buildDepartmentWing, type DepartmentWing } from "../core/departmentRoomGeometry";
import { toWorld } from "../core/geometry";
import { getDeskLocations } from "../core/navigation";
import type { RenderAgent } from "../core/types";
import { AgentModel } from "../objects/agents";
import { fitOfficeCameraFrame, SCENE_CAMERA_FOV } from "../systems/cameraLighting";
import { SceneErrorBoundary } from "../systems/SceneErrorBoundary";
import { DepartmentWingScene } from "./DepartmentWingScene";

function FloorCamera({ floor: { x, y, w, h } }: { floor: DepartmentWing["floor"] }) {
  const { camera, size } = useThree();
  const frame = useMemo(() => {
    const min = toWorld(x, y);
    const max = toWorld(x + w, y + h);
    max[1] = 2.4;
    return fitOfficeCameraFrame({ min, max }, size.width / Math.max(1, size.height));
  }, [x, y, w, h, size.width, size.height]);
  useLayoutEffect(() => {
    camera.position.set(...frame.pos);
    camera.lookAt(...frame.target);
    camera.updateMatrixWorld();
  }, [camera, frame]);
  return <OrbitControls target={frame.target} minDistance={4} maxPolarAngle={Math.PI / 2.2} />;
}

function FloorAgents({ actors, onChat }: { actors: RenderAgent[]; onChat: (id: string) => void }) {
  const agentsRef = useRef<RenderAgent[]>([]);
  const lookupRef = useRef(new Map<string, RenderAgent>());
  useLayoutEffect(() => {
    agentsRef.current = actors.map((actor) => ({ ...actor }));
    lookupRef.current = new Map(agentsRef.current.map((actor) => [actor.id, actor]));
  }, [actors]);
  return actors.map((actor) => {
    const [x, , z] = toWorld(actor.x, actor.y);
    return (
      <group key={actor.id}>
        <Suspense fallback={null}>
          <AgentModel agentId={actor.id} name="" status={actor.status} color={actor.color}
            appearance={"avatarProfile" in actor ? actor.avatarProfile : undefined}
            agentsRef={agentsRef} agentLookupRef={lookupRef} onClick={onChat} />
        </Suspense>
        <Html center position={[x, 1.77, z]} zIndexRange={[12, 9]}>
          <button type="button" onClick={() => onChat(actor.id)} title={t("Open chat")}
            className="flex w-max max-w-36 items-center gap-1.5 rounded border border-white/30 bg-slate-950 px-2 py-1 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-cyan-300">
            <span className={`size-2 shrink-0 rounded-full ${actor.status === "error" ? "bg-red-400" : actor.status === "working" ? "bg-green-400" : "bg-amber-400"}`} />
            <span className="truncate">{actor.name}</span>
          </button>
        </Html>
      </group>
    );
  });
}

function placeAgents(view: DepartmentFloorView, wing: DepartmentWing) {
  const seats = getDeskLocations(wing.furniture);
  const desks = wing.furniture.filter(({ type }) => type === "desk_cubicle");
  const seatsById = new Map(desks.map(({ _uid }, index) => [_uid, seats[index]]));
  const overflow = view.agents.filter(({ id }) => !view.deskByAgentId.has(id));
  const overflowIndex = new Map(overflow.map(({ id }, index) => [id, index]));
  const columns = Math.max(1, Math.floor((wing.floor.w - 100) / 75));
  const floor = { ...wing.floor, h: wing.floor.h + Math.ceil(overflow.length / columns) * 70 };
  const actors = view.agents.map((agent): RenderAgent => {
    const seat = seatsById.get(view.deskByAgentId.get(agent.id) ?? "");
    const index = overflowIndex.get(agent.id) ?? 0;
    const { x, y } = seat ?? {
      x: wing.floor.x + 60 + (index % columns) * 75,
      y: wing.floor.y + wing.floor.h - 35 + Math.floor(index / columns) * 70,
    };
    return { ...agent, x, y, targetX: x, targetY: y, path: [], facing: 0, frame: 0, walkSpeed: 0,
      phaseOffset: 0, state: seat && agent.status === "working" ? "sitting" : "standing" };
  });
  return { floor, actors };
}

export function DepartmentFloor3D({ view, floorMenu, onChat, onSwitchToPixel }: {
  view: DepartmentFloorView;
  floorMenu?: ReactNode;
  onChat: (id: string) => void;
  onSwitchToPixel: () => void;
}) {
  const [theme] = useOfficeTheme();
  const wing = useMemo(() => buildDepartmentWing(view.plan, "floor"), [view.plan]);
  const { floor, actors } = useMemo(() => placeAgents(view, wing), [view, wing]);
  const sceneWing = useMemo(() => ({ ...wing, floor }), [wing, floor]);
  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-900">
      <div className="absolute left-3 right-3 top-3 z-20 flex items-start justify-between gap-3">
        <h2 className="min-w-0 truncate rounded border border-cyan-300/25 bg-slate-950/90 px-3 py-1.5 text-sm font-semibold text-cyan-50">
          {view.name}
        </h2>
        <div className="flex shrink-0 items-center gap-2">
          {floorMenu}
          <button type="button" onClick={onSwitchToPixel} title={t("Switch to the 2D office")}
            className="shrink-0 rounded border border-cyan-300/25 bg-slate-950/90 px-2.5 py-1.5 text-sm text-cyan-50">2D</button>
        </div>
      </div>
      <SceneErrorBoundary>
        <Canvas data-testid="department-floor-3d" data-department-floor={view.id}
          dpr={[0.8, 1]} camera={{ fov: SCENE_CAMERA_FOV, near: 0.3, far: 400 }}>
          <color attach="background" args={[theme === "forest-lodge" ? "#29352e" : "#182337"]} />
          <hemisphereLight args={["#fff6df", "#8192b6", 2.1]} />
          <directionalLight position={[6, 12, 8]} intensity={1.7} />
          <FloorCamera floor={floor} />
          <DepartmentWingScene wing={sceneWing} forestLodge={theme === "forest-lodge"} />
          <FloorAgents actors={actors} onChat={onChat} />
        </Canvas>
      </SceneErrorBoundary>
    </div>
  );
}
