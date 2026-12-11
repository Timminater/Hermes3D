import { describe, expect, it, vi } from "vitest";
import { writeNativeWizardIdentity } from "@/features/agents/operations/nativeProfileWizard";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";

const identity = "# Identity\n\n- Name: Research agent\n";

const fixture = (methods: string[]) => {
  const profile = { id: "research-agent", workspace: "/profiles/research-agent" };
  const hello = { adapterType: "hermes-agent", nativeOperationScope: "fixture", features: { methods } };
  let refuseWrite = true;
  const call = vi.fn(async (method: string, input: { agentId?: string; content?: string }) => {
    if (method === "agents.create") return { agentId: profile.id, workspace: profile.workspace };
    if (method === "agents.list") return { agents: [profile] };
    expect(input.agentId).toBe(profile.id);
    if (method === "agents.files.set") {
      expect(input.content).toBe(identity);
      if (refuseWrite) throw new Error("File write failed");
    }
    return { file: { content: identity, missing: false } };
  });
  const client = { call, getLastHello: () => hello } as unknown as GatewayClient;
  return { client, call, allowWrite: () => { refuseWrite = false; } };
};

describe("native profile wizard", () => {
  it("checks file capability before provisioning a real profile", async () => {
    const { call, client } = fixture(["agents.create"]);
    await expect(writeNativeWizardIdentity({ client, pending: { current: null }, name: "Research agent", content: identity }))
      .rejects.toThrow("profile file extension");
    expect(call).not.toHaveBeenCalled();
  });

  it("retries a failed identity write against the same confirmed native profile", async () => {
    const { call, client, allowWrite } = fixture(["agents.create", "agents.files.set"]);
    const input = { client, pending: { current: null }, name: "Research agent", content: identity };
    await expect(writeNativeWizardIdentity(input)).rejects.toThrow("File write failed");
    allowWrite();
    await expect(writeNativeWizardIdentity(input)).resolves.toEqual({ id: "research-agent" });
    expect(call.mock.calls.map(([method]) => method)).toEqual([
      "agents.create", "agents.files.set", "agents.list", "agents.files.set", "agents.files.get",
    ]);
  });
});
