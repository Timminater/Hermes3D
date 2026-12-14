import type { DepartmentRoom, DepartmentRoomPlan } from "./departmentRooms";
import { LOCAL_OFFICE_CANVAS_HEIGHT, LOCAL_OFFICE_CANVAS_WIDTH } from "./district";
import { astar, isNavPointFree, type NavGrid } from "./navigation";
import type { FurnitureItem, RenderAgent } from "./types";

export const DEPARTMENT_WING_ENTRANCE = { north: 275, south: 425 };

const blockWidth = 825;
const blockDepth = 450;
const teamWidth = 535;
const leadWidth = 215;
const roomDepth = 325;
const doorWidth = 130;
const thickness = 8;

type Rectangle = { x: number; y: number; w: number; h: number };

export type PlacedDepartmentRoom = Rectangle & {
  room: DepartmentRoom;
  doorX: number;
  doorWidth: number;
  color: string;
};

const teamColors = ["#47676b", "#616084", "#8a5c55", "#566d54", "#6e533f", "#43637d"];

export type DepartmentWing = {
  floor: Rectangle;
  rooms: PlacedDepartmentRoom[];
  furniture: FurnitureItem[];
  entranceWalls: FurnitureItem[];
};

type ActorWalk = Pick<RenderAgent, "x" | "y" | "targetX" | "targetY" | "path" | "state">;

export function reconcileDepartmentWalk<T extends ActorWalk>(actor: T, grid: NavGrid): T | undefined {
  if (!isNavPointFree(grid, actor.x, actor.y)) return undefined;
  if (actor.path.length === 0) return actor;
  if (!isNavPointFree(grid, actor.targetX, actor.targetY)) {
    return { ...actor, path: [], targetX: actor.x, targetY: actor.y, state: "standing" };
  }
  return { ...actor, path: astar(actor.x, actor.y, actor.targetX, actor.targetY, grid) };
}

export function buildDepartmentWing(plan: DepartmentRoomPlan, presentation: "wing" | "floor" = "wing"): DepartmentWing {
  const standalone = presentation === "floor";
  const wingX = standalone ? 0 : LOCAL_OFFICE_CANVAS_WIDTH;
  const wingY = standalone ? 0 : 250;
  const firstRoomX = wingX + 125;
  const firstRoomY = wingY + 150;
  const teams = plan.rooms.filter((room) => room.kind === "department");
  const leads = new Map(plan.rooms.filter((room) => room.kind === "lead").map((room) => [room.departmentId, room]));
  const director = plan.rooms.find((room) => room.kind === "director");
  const columns = Math.max(1, Math.ceil(Math.sqrt((teams.length + 1) / 2)));
  const rooms: PlacedDepartmentRoom[] = [];
  const furniture: FurnitureItem[] = [];

  function addRoom(room: DepartmentRoom, rect: Rectangle, color: string) {
    const { x, y, w, h } = rect;
    const doorX = x + (w - doorWidth) / 2;
    rooms.push({ ...rect, room, doorX, doorWidth, color });
    const wall = (key: string, x: number, y: number, w: number, h: number): FurnitureItem =>
      ({ _uid: `${room.id}:wall:${key}`, type: "wall", x, y, w, h });
    furniture.push(
      wall("north-west", x, y, doorX - x, thickness),
      wall("north-east", doorX + doorWidth, y, x + w - doorX - doorWidth, thickness),
      wall("west", x, y, thickness, h),
      wall("east", x + w - thickness, y, thickness, h),
      wall("south", x, y + h - thickness, w, thickness),
    );
    room.desks.forEach(({ id }, index) => {
      const team = room.kind === "department";
      const deskX = team ? x + 85 + (index % 3) * 145 : x + (w - 100) / 2;
      const deskY = team ? y + 100 + Math.floor(index / 3) * 125 : y + 150;
      furniture.push(
        { _uid: id, type: "desk_cubicle", x: deskX, y: deskY, id },
        { _uid: `${id}:chair`, type: "chair", x: deskX + 28, y: deskY - 17, facing: 180 },
        { _uid: `${id}:computer`, type: "computer", x: deskX + 20, y: deskY - 13 },
      );
    });
  }

  if (director) {
    addRoom(director, { x: firstRoomX, y: firstRoomY, w: 340, h: roomDepth }, "#805d42");
  }
  teams.forEach((room, index) => {
    const block = index + Number(Boolean(director));
    const x = firstRoomX + (block % columns) * blockWidth;
    const y = firstRoomY + Math.floor(block / columns) * blockDepth;
    const color = teamColors[index % teamColors.length];
    addRoom(room, { x, y, w: teamWidth, h: roomDepth }, color);
    const lead = leads.get(room.departmentId);
    if (lead) addRoom(lead, { x: x + teamWidth + 25, y, w: leadWidth, h: roomDepth }, color);
  });

  const farX = Math.max(firstRoomX, ...rooms.map((room) => room.x + room.w));
  const farY = Math.max(firstRoomY, ...rooms.map((room) => room.y + room.h));
  const floor = { x: wingX, y: wingY, w: farX + 100 - wingX, h: farY + 100 - wingY };
  // Match the visible opening in the HQ perimeter. Cell padding leaves a
  // full-width passage between the original office and the new corridor.
  const entranceWalls: FurnitureItem[] = standalone ? [] : [
    { _uid: "department-wing:entrance:north", type: "wall", x: wingX - 4, y: 0, w: 8, h: DEPARTMENT_WING_ENTRANCE.north },
    { _uid: "department-wing:entrance:south", type: "wall", x: wingX - 4, y: DEPARTMENT_WING_ENTRANCE.south, w: 8, h: LOCAL_OFFICE_CANVAS_HEIGHT - DEPARTMENT_WING_ENTRANCE.south },
  ];
  return { floor, rooms, furniture, entranceWalls };
}
