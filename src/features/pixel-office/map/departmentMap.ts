import { t } from "@/i18n";
import {
  allocateDepartmentRoomDesks,
  departmentRoomLabel,
  type DepartmentRoomPlan,
} from "@/features/retro-office/core/departmentRooms";
import type {
  PixelGroundTile,
  PixelDeskSlot,
  PixelOfficeMap,
  PixelObjectKind,
  PixelZoneKind,
} from "@/features/pixel-office/types";
import { buildHermesHqMap } from "./hermesHqMap";

const ROOM_WIDTH = 12;
const ROOM_HEIGHT = 10;
const AISLE_WIDTH = 2;

const FURNISHINGS = {
  department: { floor: "carpet_blue", zone: "department" },
  lead: { floor: "floor_wood", zone: "lead_office" },
  director: { floor: "carpet_purple", zone: "director_office" },
} satisfies Record<string, { floor: PixelGroundTile; zone: PixelZoneKind }>;

export function buildDepartmentPixelFloor(plan: DepartmentRoomPlan): PixelOfficeMap {
  const cols = 30;
  const rows = 5;
  const entrance: PixelOfficeMap = {
    cols, rows,
    ground: new Array<PixelGroundTile>(cols * rows).fill("floor_cream"),
    objects: [], zones: [], desks: [],
    stations: [3, 6, 9, 12, 18, 21, 24, 27].map((tx) => ({
      id: `floor:break:${tx}`, kind: "wander", tx, ty: 2, facing: "down",
    })),
    spawn: { tx: 15, ty: 2 },
  };
  return buildDepartmentPixelMap(plan, entrance, "floor");
}

export function buildDepartmentPixelMap(plan: DepartmentRoomPlan, hq = buildHermesHqMap(), presentation: "wing" | "floor" = "wing"): PixelOfficeMap {
  const zones = hq.zones.map((zone) => {
    if (zone.id === "z-product") return { ...zone, label: t("Shared desks") };
    if (zone.id === "z-cx") return { ...zone, label: null };
    return zone;
  });
  if (plan.rooms.length === 0) return { ...hq, zones };

  // Keep the wing compact while allowing it to grow in both directions as
  // departments are added. Reserve the first pair for the director's office
  // so each department and its lead can share the same stretch of corridor.
  const hasDepartments = presentation === "wing" && plan.rooms.length > 1;
  const slots = plan.rooms.length + Number(hasDepartments);
  const columns = presentation === "floor" ? 2 : hasDepartments ? Math.max(4, Math.ceil(Math.sqrt(slots) / 2) * 2) : 1;
  const rowsOfRooms = Math.ceil(slots / columns);
  const wingWidth = columns * (ROOM_WIDTH + AISLE_WIDTH) - AISLE_WIDTH;
  const wingHeight = rowsOfRooms * (ROOM_HEIGHT + AISLE_WIDTH) - AISLE_WIDTH;
  const left = Math.max(3, Math.floor((hq.cols - wingWidth) / 2));
  const top = hq.rows + 2;
  const cols = Math.max(hq.cols, left + wingWidth + 3);
  const rows = top + wingHeight + 3;
  const ground = new Array<PixelGroundTile>(cols * rows).fill("grass");
  const objects = [...hq.objects];
  const desks = [...hq.desks];

  const paint = (tile: PixelGroundTile, tx: number, ty: number, tw: number, th: number) => {
    for (let y = ty; y < ty + th; y += 1) {
      ground.fill(tile, y * cols + tx, y * cols + tx + tw);
    }
  };
  for (let y = 0; y < hq.rows; y += 1) {
    for (let x = 0; x < hq.cols; x += 1) {
      ground[y * cols + x] = hq.ground[y * hq.cols + x];
    }
  }

  const outerLeft = left - 2;
  const outerRight = left + wingWidth + 1;
  const outerTop = hq.rows - 1;
  const outerBottom = top + wingHeight + 1;
  paint("floor_cream", outerLeft + 1, outerTop, outerRight - outerLeft - 1, outerBottom - outerTop);
  paint("wall", outerLeft, outerTop, 1, outerBottom - outerTop + 1);
  paint("wall", outerRight, outerTop, 1, outerBottom - outerTop + 1);
  paint("wall", outerLeft, outerTop, outerRight - outerLeft + 1, 1);
  paint("wall", outerLeft, outerBottom, outerRight - outerLeft + 1, 1);

  const entranceX = Math.floor(hq.cols / 2);
  paint("floor_cream", entranceX, hq.rows - 2, 2, 2);

  for (const [index, room] of plan.rooms.entries()) {
    const centeredDirector = hasDepartments && room.kind === "director";
    const slot = hasDepartments && !centeredDirector ? index + 1 : index;
    const column = slot % columns + (centeredDirector ? 0.5 : 0);
    const tx = left + column * (ROOM_WIDTH + AISLE_WIDTH);
    const ty = top + Math.floor(slot / columns) * (ROOM_HEIGHT + AISLE_WIDTH);
    const { floor, zone } = FURNISHINGS[room.kind];
    paint(floor, tx, ty, ROOM_WIDTH, ROOM_HEIGHT);
    paint("wall", tx, ty, 1, ROOM_HEIGHT);
    paint("wall", tx + ROOM_WIDTH - 1, ty, 1, ROOM_HEIGHT);
    paint("wall", tx, ty, ROOM_WIDTH, 1);
    paint("wall", tx, ty + ROOM_HEIGHT - 1, ROOM_WIDTH, 1);
    paint("wall_window", tx + 2, ty, 2, 1);
    paint("wall_window", tx + ROOM_WIDTH - 4, ty, 2, 1);
    paint("floor_cream", tx + ROOM_WIDTH / 2 - 1, ty, 2, 1);

    const addObject = (kind: PixelObjectKind, key: string, dx: number, dy: number) => {
      objects.push({ id: `${room.id}:${key}`, kind, tx: tx + dx, ty: ty + dy });
    };
    zones.push({ id: room.id, kind: zone, label: departmentRoomLabel(room), tx, ty, tw: ROOM_WIDTH, th: ROOM_HEIGHT });

    addObject("plant_tall", "plant", 1, 1);
    if (room.kind === "department") {
      addObject("whiteboard", "whiteboard", 8, 1);
    } else {
      addObject("bookshelf", "bookshelf", 8, 1);
      addObject("rug", "rug", 7, 5);
      addObject("sofa_h", "sofa", 8, 7);
      addObject(room.kind === "director" ? "aquarium" : "lamp", "accent", 1, 7);
    }

    for (const [seatIndex, desk] of room.desks.entries()) {
      const deskX = room.kind === "department" ? 2 + (seatIndex % 3) * 3 : 4;
      const deskY = room.kind === "department" ? 3 + Math.floor(seatIndex / 3) * 3 : 4;
      addObject("desk_monitor", `${desk.id}:desk`, deskX, deskY);
      addObject("chair", `${desk.id}:chair`, deskX, deskY + 1);
      desks.push({
        id: desk.id,
        deskTx: tx + deskX,
        deskTy: ty + deskY,
        seatTx: tx + deskX,
        seatTy: ty + deskY + 1,
        facing: "up",
      });
    }
  }

  return {
    ...hq, cols, rows, ground, objects, zones, desks,
    cameraFocus: { tx: entranceX, ty: outerTop },
  };
}

export function allocatePixelRoomDesks({ sharedDesks, plan, agentIds, assignments }: {
  sharedDesks: readonly PixelDeskSlot[];
  plan: DepartmentRoomPlan;
  agentIds: readonly string[];
  assignments?: Readonly<Record<string, string>>;
}): ReadonlyMap<string, string> {
  const allocated = allocateDepartmentRoomDesks({
    plan, agentIds, assignments: assignments ?? {}, overflowDeskIds: sharedDesks.map(({ id }) => id),
  });
  return new Map(Object.entries(allocated.assignments).map(([deskId, agentId]) => [agentId, deskId]));
}
