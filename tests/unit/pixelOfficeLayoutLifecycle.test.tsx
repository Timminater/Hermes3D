import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { OfficeOrganization } from "@/features/office/organization/organizationState";
import { PixelOffice2D, type PixelOffice2DProps } from "@/features/pixel-office/PixelOffice2D";
import type { PixelSceneBridge } from "@/features/pixel-office/PixelSceneBridge";
import type { PixelOfficeMap } from "@/features/pixel-office/types";
import { saveOfficeLayout } from "@/features/retro-office/core/courtyardPersistence";
import { defaultStudioVoiceRepliesPreference } from "@/lib/studio/settings";

const { createScene, destroyGame } = vi.hoisted(() => ({
  createScene: vi.fn<(options: { bridge: PixelSceneBridge; map: PixelOfficeMap }) => object>(() => ({})),
  destroyGame: vi.fn(),
}));

vi.mock("@/features/pixel-office/scene/PixelOfficeScene", () => ({ createPixelOfficeScene: createScene }));
vi.mock("phaser", () => ({
  Game: class { readonly destroy = destroyGame; },
  AUTO: 0,
  Scale: { RESIZE: 0, CENTER_BOTH: 0 },
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

it("updates room assignments without rebuilding the scene until its geometry changes", async () => {
  saveOfficeLayout("departments");
  const department = { id: "design", name: "Design", leadId: "alice" };
  const organization: OfficeOrganization = {
    revision: 1,
    departments: [department],
    members: ["alice", "bob"].map((agentId) => ({
      agentId, departmentId: department.id, managerId: null, role: "Designer",
    })),
  };
  const props: PixelOffice2DProps = {
    agents: ["alice", "bob"].map((id) => ({ id, name: id, color: "#645df0", item: "", status: "working" })),
    organization,
    renderMode: "2d",
    onRenderModeChange: vi.fn(),
    officeTitle: "HQ",
    officeTitleLoaded: true,
    remoteOfficeEnabled: false,
    remoteOfficeSourceKind: "presence_endpoint",
    remoteOfficeLabel: "",
    remoteOfficePresenceUrl: "",
    remoteOfficeGatewayUrl: "",
    remoteOfficeTokenConfigured: false,
    audioSettings: {
      loaded: true,
      preference: defaultStudioVoiceRepliesPreference(),
      saveError: null,
      isSpeechAllowed: () => false,
      voiceId: null,
      onChange: vi.fn(),
      onVoiceChange: vi.fn(),
      onPreview: async () => null,
      onStopPlayback: vi.fn(),
    },
  };
  const { rerender } = render(<PixelOffice2D {...props} />);
  await waitFor(() => expect(createScene).toHaveBeenCalledTimes(1));
  const { bridge } = createScene.mock.calls[0][0];
  const leadSeat = bridge.getState().roomDeskByAgentId?.get("alice");
  expect(leadSeat).toBe("office-room:lead:design:desk:1");

  const transferredLead = { ...organization, revision: 2, departments: [{ ...department, leadId: "bob" }] };
  rerender(<PixelOffice2D {...props} organization={transferredLead} />);
  expect(bridge.getState().roomDeskByAgentId?.get("bob")).toBe(leadSeat);
  expect(createScene).toHaveBeenCalledTimes(1);
  expect(destroyGame).not.toHaveBeenCalled();

  const renamedDepartment = {
    ...transferredLead,
    revision: 3,
    departments: [{ ...transferredLead.departments[0], name: "Engineering" }],
  };
  rerender(<PixelOffice2D {...props} organization={renamedDepartment} />);
  await waitFor(() => expect(createScene).toHaveBeenCalledTimes(2));
  expect(destroyGame).toHaveBeenCalledTimes(1);
  expect(createScene.mock.calls[1][0].map.zones.some(({ label }) => label === "Engineering")).toBe(true);
});
