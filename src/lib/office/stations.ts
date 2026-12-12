export const OFFICE_STATIONS = [
  { id: "github", label: "GitHub terminal", furniture: "server_terminal", detail: "Browse pull requests from the server room." },
  { id: "qa", label: "QA lab", furniture: "qa_terminal", detail: "Open the QA workbench." },
  { id: "phone", label: "Phone booth", furniture: "phone_booth", detail: "Try a simulated call." },
  { id: "sms", label: "Messaging booth", furniture: "sms_booth", detail: "Try a simulated text message." },
] as const;

export type OfficeStation = typeof OFFICE_STATIONS[number]["id"];
export type OfficeStationRequest = { station: OfficeStation };

export type OfficeRoomAudioPreference = { enabled: boolean; volume: number };
