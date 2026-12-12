import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AgentAvatarCreatorModal } from "@/features/agents/components/AgentAvatarCreatorModal";
import { createDefaultAgentAvatarProfile } from "@/lib/avatars/profile";

vi.mock("@/features/agents/components/AgentAvatarPreview3D", () => ({
  AgentAvatarPreview3D: () => <div data-testid="avatar-preview-3d">preview</div>,
}));

describe("AgentAvatarCreatorModal", () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("saves the edited avatar profile", async () => {
    const initialProfile = createDefaultAgentAvatarProfile("seed-a");
    const onSave = vi.fn(async () => {});

    render(
      <AgentAvatarCreatorModal
        open
        agentId="agent-1"
        agentName="Agent One"
        initialProfile={initialProfile}
        onClose={() => {}}
        onSave={onSave}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Backpack" }));
    fireEvent.click(screen.getByRole("button", { name: "Save avatar" }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        seed: "seed-a",
        accessories: expect.objectContaining({
          backpack: !initialProfile.accessories.backpack,
        }),
      })
    );
  });

  it("applies a female preset and saves the opt-in model without discarding classic styling", () => {
    const initialProfile = createDefaultAgentAvatarProfile("preset-seed");
    const onSave = vi.fn();
    render(
      <AgentAvatarCreatorModal
        open
        agentId="agent-1"
        agentName="Agent One"
        initialProfile={initialProfile}
        onClose={() => {}}
        onSave={onSave}
      />,
    );

    const model = screen.getByRole("combobox", { name: "3D avatar model" });
    expect(model).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Long hair and skirt" }));
    fireEvent.change(model, { target: { value: "orbital" } });
    expect(screen.queryByRole("button", { name: "Long hair and skirt" })).not.toBeInTheDocument();

    fireEvent.change(model, { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Long hair and skirt" })).toBeVisible();
    fireEvent.change(model, { target: { value: "orbital" } });
    fireEvent.click(screen.getByRole("button", { name: "Save avatar" }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        seed: initialProfile.seed,
        model: "orbital",
        accessories: initialProfile.accessories,
        hair: { style: "long", color: "#3e2723" },
        clothing: expect.objectContaining({ bottomStyle: "skirt" }),
      }),
    );
  });
});
