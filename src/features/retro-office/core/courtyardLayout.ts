import { LOCAL_OFFICE_ZONE } from "@/features/retro-office/core/district";
import { getItemBounds } from "@/features/retro-office/core/geometry";
import { buildNavGrid, isNavAreaFree, type NavGrid } from "@/features/retro-office/core/navigation";
import type { CanvasPoint, FacingPoint, FurnitureItem, FurnitureSeed } from "@/features/retro-office/core/types";

export const OFFICE_LAYOUT_OPTIONS = [
  { id: "standard", label: "Standard" },
  { id: "courtyard", label: "Courtyard" },
  { id: "departments", label: "Department offices" },
  { id: "floors", label: "Department floors" },
] as const;

export type OfficeLayout = (typeof OFFICE_LAYOUT_OPTIONS)[number]["id"];

export type OfficeLayoutPreference = {
  layout: OfficeLayout;
  onChange: (layout: OfficeLayout) => void;
};

export type CourtyardRect = CanvasPoint & { w: number; h: number };

export const COURTYARD_ZONES = {
  work: { x: 25, y: 25, w: 755, h: 665 },
  lounge: { x: 786, y: 25, w: 411, h: 665 },
  gym: { x: 1203, y: 25, w: 572, h: 330 },
  garden: { x: 1203, y: 361, w: 572, h: 329 },
} satisfies Record<string, CourtyardRect>;

export const COURTYARD_POOL = { x: 1400, y: 475, w: 300, h: 135 };

export const COURTYARD_WALLS = [
  { x: 20, y: 20, w: 1760, h: 8, height: 1.52 },
  { x: 20, y: 28, w: 8, h: 663, height: 1.25 },
  { x: 1772, y: 28, w: 8, h: 663, height: 1.18 },
  { x: 20, y: 690, w: 1760, h: 8, height: 0.18 },
  { x: 777, y: 28, w: 9, h: 465, height: 1.18 },
  { x: 1195, y: 28, w: 9, h: 225, height: 1.3 },
  { x: 1195, y: 390, w: 9, h: 135, height: 0.7 },
  { x: 1204, y: 350, w: 132, h: 8, height: 0.8 },
  { x: 1490, y: 350, w: 282, h: 8, height: 0.8 },
] as const;

export const COURTYARD_PLANTERS = [
  { x: 1235, y: 409, w: 55, h: 68 },
  { x: 1235, y: 522, w: 55, h: 68 },
  { x: 1735, y: 405, w: 30, h: 243 },
] as const;

const COURTYARD_OBSTACLES = [
  ...COURTYARD_WALLS,
  ...COURTYARD_PLANTERS,
  COURTYARD_POOL,
];

export const COURTYARD_SPAWN_POINTS = [
  { x: 287, y: 637 },
  { x: 462, y: 637 },
  { x: 637, y: 637 },
] as const;

export const COURTYARD_ROAM_POINTS = [
  ...COURTYARD_SPAWN_POINTS,
  { x: 887, y: 612 },
  { x: 1087, y: 587 },
  { x: 1437, y: 287 },
  { x: 1387, y: 412 },
  { x: 1512, y: 662 },
] as const;

export const COURTYARD_GYM_FALLBACK = { x: 1437, y: 287, facing: Math.PI };
export const COURTYARD_QA_FALLBACK = { x: 227, y: 420, facing: -Math.PI / 2 };
export const COURTYARD_SERVER_FALLBACK = { x: 244, y: 345, facing: -Math.PI / 2 };

const furniture: Record<string, FurnitureSeed> = {
  "standup-table": { type: "round_table", x: 100, y: 103, r: 53 },
  "standup-west": { type: "chair", x: 58, y: 142, facing: 90 },
  "standup-east": { type: "chair", x: 218, y: 143, facing: 270 },
  "standup-north": { type: "chair", x: 143, y: 61, facing: 0 },
  "standup-south": { type: "chair", x: 143, y: 217, facing: 180 },
  "server-rack": { type: "server_rack", x: 74, y: 290 },
  "server-terminal": { type: "server_terminal", x: 150, y: 306 },
  "qa-terminal": { type: "qa_terminal", x: 63, y: 414 },
  "device-rack": { type: "device_rack", x: 63, y: 501 },
  "test-bench": { type: "test_bench", x: 63, y: 589 },
  printer: { type: "printer", x: 235, y: 477 },
  "work-plant": { type: "plant", x: 212, y: 571 },
  "work-trash": { type: "trash", x: 721, y: 594 },
  "coffee-counter": { type: "cabinet", x: 809, y: 53, w: 160, h: 40 },
  "coffee-machine": { type: "coffee_machine", x: 831, y: 55, elevation: 0.56 },
  mug: { type: "mug", x: 888, y: 65, elevation: 0.6 },
  kanban: { type: "kanban_board", x: 1018, y: 48, facing: 180 },
  "lounge-couch": { type: "couch", x: 801, y: 161, w: 114, h: 40, facing: 180, color: "#b97051" },
  "reading-couch": { type: "couch", x: 799, y: 258, w: 112, h: 40, color: "#4b7972" },
  "coffee-table": { type: "table_rect", x: 827, y: 215, w: 68, h: 29 },
  beanbag: { type: "beanbag", x: 948, y: 204, color: "#d4a557" },
  jukebox: { type: "jukebox", x: 802, y: 415 },
  "phone-booth": { type: "phone_booth", x: 1096, y: 123 },
  "sms-booth": { type: "sms_booth", x: 1125, y: 417 },
  atm: { type: "atm", x: 1066, y: 501 },
  "ping-pong": { type: "pingpong", x: 915, y: 327, w: 100, h: 60 },
  "lounge-plant": { type: "plant", x: 1122, y: 632 },
  "water-cooler": { type: "water_cooler", x: 835, y: 555 },
  treadmill: { type: "treadmill", x: 1240, y: 96 },
  "exercise-bike": { type: "exercise_bike", x: 1390, y: 99 },
  "weight-bench": { type: "weight_bench", x: 1535, y: 99 },
  "dumbbell-rack": { type: "dumbbell_rack", x: 1667, y: 69 },
  "rowing-machine": { type: "rowing_machine", x: 1245, y: 205 },
  "punching-bag": { type: "punching_bag", x: 1690, y: 211 },
  "yoga-mat": { type: "yoga_mat", x: 1541, y: 236, color: "#3d9b8c" },
  "garden-bench": { type: "couch", x: 1533, y: 393, w: 108, h: 37, facing: 180, color: "#b08d61" },
  "garden-plant": { type: "plant", x: 1699, y: 637 },
};

export function createCourtyardFurniture(): FurnitureItem[] {
  const desks: FurnitureItem[] = [];
  for (const [row, y] of [100, 250, 400, 550].entries()) {
    for (const [column, x] of [315, 465, 615].entries()) {
      const index = row * 3 + column;
      desks.push(
        { _uid: `courtyard-desk-${index}`, id: `desk_${index}`, type: "desk_cubicle", x, y },
        { _uid: `courtyard-chair-${index}`, type: "chair", x: x + 28, y: y - 10, facing: 180 },
        { _uid: `courtyard-computer-${index}`, type: "computer", x: x + 20, y: y - 13 },
        { _uid: `courtyard-keyboard-${index}`, type: "keyboard", x: x + 30, y: y - 5 },
      );
    }
  }
  return [
    ...desks,
    ...Object.entries(furniture).map(([id, item]) => ({ ...item, _uid: `courtyard-${id}` })),
  ];
}

const collisionFurniture: FurnitureItem[] = COURTYARD_OBSTACLES.map((rect, index) => ({
  ...rect,
  _uid: `courtyard-obstacle-${index}`,
  type: "wall",
}));

export const buildCourtyardNavGrid = (items: FurnitureItem[]) =>
  buildNavGrid([...items, ...collisionFurniture]);

export function canPlaceInCourtyard(item: FurnitureItem): boolean {
  const box = getItemBounds(item);
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  if (box.x < 28 || box.y < 28 || right > LOCAL_OFFICE_ZONE.maxX - 28 || bottom > 690) {
    return false;
  }
  return !COURTYARD_OBSTACLES.some(({ x, y, w, h }) =>
    x < right && x + w > box.x && y < bottom && y + h > box.y,
  );
}

// Equipment models have different footprints. Keep the existing animation
// styles, but put the actor in an adjacent clear cell where needed.
export function getCourtyardApproach(grid: NavGrid, target: FacingPoint): FacingPoint {
  if (isNavAreaFree(grid, target.x, target.y, 7)) return target;
  for (const radius of [25, 50, 75, 100, 125]) {
    const offsets = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, Math.PI];
    for (const offset of offsets) {
      const approach = target.facing + offset;
      const x = target.x - Math.sin(approach) * radius;
      const y = target.y - Math.cos(approach) * radius;
      if (isNavAreaFree(grid, x, y, 7)) return { x, y, facing: approach };
    }
  }
  return target;
}

export function getCourtyardServerTarget(items: FurnitureItem[], grid: NavGrid): FacingPoint {
  const terminal = items.find(({ type }) => type === "server_terminal");
  if (!terminal) return COURTYARD_SERVER_FALLBACK;
  const { x, y, w, h } = getItemBounds(terminal);
  const facing = ((terminal.facing ?? 0) * Math.PI) / 180 + Math.PI;
  return getCourtyardApproach(grid, {
    x: x + w / 2 - Math.sin(facing) * 55,
    y: y + h / 2 - Math.cos(facing) * 55,
    facing,
  });
}
