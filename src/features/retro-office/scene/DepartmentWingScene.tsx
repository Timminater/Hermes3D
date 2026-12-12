import { Html } from "@react-three/drei";
import { memo, Suspense, useMemo } from "react";
import { SCALE } from "../core/constants";
import type { DepartmentWing } from "../core/departmentRoomGeometry";
import { departmentRoomLabel } from "../core/departmentRooms";
import { toWorld } from "../core/geometry";
import { InstancedFurnitureItems } from "../objects/furniture";
import { InstancedWallSegmentsModel } from "../objects/primitives";

export const DepartmentWingScene = memo(function DepartmentWingScene({ wing, forestLodge, onDeskClick }: {
  wing: DepartmentWing;
  forestLodge: boolean;
  onDeskClick?: (uid: string) => void;
}) {
  const { floor, rooms, furniture } = wing;
  const [floorX, , floorZ] = toWorld(floor.x + floor.w / 2, floor.y + floor.h / 2);
  const fixedItems = useMemo(() => ({
    walls: furniture.filter(({ type }) => type === "wall"),
    desks: furniture.filter(({ type }) => type === "desk_cubicle"),
    chairs: furniture.filter(({ type }) => type === "chair"),
    computers: furniture.filter(({ type }) => type === "computer"),
  }), [furniture]);
  return (
    <group>
      <mesh position={[floorX, 0, floorZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[floor.w * SCALE, floor.h * SCALE]} />
        <meshStandardMaterial color={forestLodge ? "#9c856c" : "#b0a394"} roughness={0.88} />
      </mesh>
      {rooms.map(({ room, x, y, w, h, doorX, doorWidth, color }) => {
        const [roomX, , roomZ] = toWorld(x + w / 2, y + h / 2);
        const [frameX, , frameZ] = toWorld(doorX + doorWidth / 2, y + 4);
        const label = departmentRoomLabel(room);
        return (
          <group key={room.id}>
            <mesh position={[roomX, 0.008, roomZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <planeGeometry args={[(w - 12) * SCALE, (h - 12) * SCALE]} />
              <meshStandardMaterial color={color} roughness={0.96} />
            </mesh>
            <mesh position={[frameX, 1.58, frameZ]} castShadow receiveShadow>
              <boxGeometry args={[(doorWidth + 6) * SCALE, 0.18, 0.18]} />
              <meshStandardMaterial color={color} roughness={0.68} />
            </mesh>
            <Html center position={[frameX, 1.95, frameZ]} zIndexRange={[8, 0]} distanceFactor={26} style={{ pointerEvents: "none" }}>
              <div
                className="pointer-events-none w-max max-w-40 truncate rounded border border-white/35 px-1.5 py-0.5 text-center font-sans text-[11px] font-semibold leading-tight text-white shadow"
                style={{ backgroundColor: color }}
              >
                {label}
              </div>
            </Html>
          </group>
        );
      })}
      <InstancedWallSegmentsModel items={fixedItems.walls} />
      <Suspense fallback={null}>
        <InstancedFurnitureItems itemType="desk_cubicle" items={fixedItems.desks} onItemClick={onDeskClick} />
        <InstancedFurnitureItems itemType="chair" items={fixedItems.chairs} />
        <InstancedFurnitureItems itemType="computer" items={fixedItems.computers} onItemClick={onDeskClick} />
      </Suspense>
    </group>
  );
});
