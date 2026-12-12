import type { FurnitureItem } from "@/features/retro-office/core/types";

export const OFFICE_STATIONS = [
  { id: "github", label: "GitHub terminal", furniture: "server_terminal", detail: "Browse pull requests from the server room." },
  { id: "qa", label: "QA lab", furniture: "qa_terminal", detail: "Open the QA workbench." },
  { id: "phone", label: "Phone booth", furniture: "phone_booth", detail: "Try a simulated call." },
  { id: "sms", label: "Messaging booth", furniture: "sms_booth", detail: "Try a simulated text message." },
] as const;

export type OfficeStation = typeof OFFICE_STATIONS[number]["id"];
export type OfficeStationRequest = { station: OfficeStation };

export type OfficeRoomAudioPreference = { enabled: boolean; volume: number };

export function resolveStationFurniture(
  station: OfficeStation,
  furniture: readonly FurnitureItem[],
  layout: "loading" | "unavailable" | "ready",
) {
  if (layout === "loading") return { kind: "pending" as const };
  if (layout === "unavailable") {
    return {
      kind: "error" as const,
      message: "The shared office layout could not load. Retry shared office preferences, then open the workstation again.",
    };
  }
  const furnitureType = OFFICE_STATIONS.find(({ id }) => id === station)?.furniture;
  const item = furniture.find(({ type }) => type === furnitureType);
  return item
    ? { kind: "ready" as const, uid: item._uid }
    : { kind: "error" as const, message: "This workstation is missing from the current layout." };
}
