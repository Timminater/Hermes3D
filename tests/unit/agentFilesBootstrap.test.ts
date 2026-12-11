import { describe, expect, it, vi } from "vitest";
import { writeGatewayAgentFiles } from "@/lib/gateway/agentFiles";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";

describe("writeGatewayAgentFiles", () => {
  it("writes and reads back each provided file for the selected agent", async () => {
    const saved = new Map<string, string>();
    const call = vi.fn(async (method: string, input: { agentId: string; name: string; content?: string }) => {
      const key = `${input.agentId}/${input.name}`;
      if (method === "agents.files.set") {
        saved.set(key, input.content ?? "");
        return { ok: true };
      }
      return { file: { missing: !saved.has(key), content: saved.get(key) } };
    });
    const client = { call } as unknown as GatewayClient;

    await writeGatewayAgentFiles({
      client,
      agentId: "agent-1",
      files: {
        "AGENTS.md": "# mission",
        "SOUL.md": "# tone",
      },
    });

    expect(call.mock.calls).toEqual([
      ["agents.files.set", { agentId: "agent-1", name: "AGENTS.md", content: "# mission" }],
      ["agents.files.get", { agentId: "agent-1", name: "AGENTS.md" }],
      ["agents.files.set", { agentId: "agent-1", name: "SOUL.md", content: "# tone" }],
      ["agents.files.get", { agentId: "agent-1", name: "SOUL.md" }],
    ]);
  });

  it("fails fast for empty agent id", async () => {
    const client = {
      call: vi.fn(async () => ({ ok: true })),
    } as unknown as GatewayClient;

    await expect(
      writeGatewayAgentFiles({
        client,
        agentId: "   ",
        files: { "AGENTS.md": "# mission" },
      })
    ).rejects.toThrow("agentId is required.");
    expect(client.call).not.toHaveBeenCalled();
  });
});
