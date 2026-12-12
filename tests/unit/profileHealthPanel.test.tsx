import { webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileHealthPanel } from "@/features/office/components/panels/ProfileHealthPanel";
import { AGENT_FILE_NAMES } from "@/lib/agents/agentFiles";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";

const agents = [
  { agentId: "default", name: "Main profile" },
  { agentId: "ops", name: "Operations" },
];

function gateway() {
  const files = new Map<string, unknown>([
    ["default/AGENTS.md", { file: { content: "Main profile text" } }],
    ["ops/AGENTS.md", { file: { content: "Separate operations text" } }],
  ]);
  const call = vi.fn(async (_method: string, params: { agentId: string; name: string }) =>
    files.get(`${params.agentId}/${params.name}`) ?? { file: { missing: true } });
  const hello = { adapterType: "hermes", features: { methods: ["agents.files.get"] } };
  const client = {
    call,
    getLastHello: () => hello,
  } as unknown as GatewayClient;
  return { client, call, files };
}

const gatewayUrl = "ws://gateway.test/agent";

describe("profile file health", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("crypto", webcrypto);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("uses explicit per-profile file reads and stores hashes and absence markers only after confirmation", async () => {
    const { client, call, files } = gateway();
    render(<ProfileHealthPanel client={client} status="connected" gatewayUrl={gatewayUrl} gatewayFileReads agents={agents} />);
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Scan profile" }));
    expect(await screen.findByText("Untracked")).toBeInTheDocument();
    expect(call.mock.calls).toEqual(AGENT_FILE_NAMES.map((name) =>
      ["agents.files.get", { agentId: "default", name }]));
    expect(localStorage.length).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Review baseline" }));
    expect(localStorage.length).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Approve baseline" }));

    expect(screen.getByRole("status")).toHaveTextContent("Baseline saved in this browser.");
    const key = localStorage.key(0)!;
    const captured = JSON.parse(localStorage.getItem(key)!);
    expect(captured.hashes["AGENTS.md"]).toMatch(/^[a-f0-9]{64}$/);
    expect(captured.hashes["TOOLS.md"]).toBeNull();
    expect(localStorage.getItem(key)).not.toContain("Main profile text");

    files.set("default/AGENTS.md", { file: { content: "Changed instructions" } });
    files.set("default/TOOLS.md", { file: { content: "New tools" } });
    fireEvent.click(screen.getByRole("button", { name: "Scan again" }));
    expect(await screen.findByText("Changed")).toBeInTheDocument();
    expect(screen.getByText("Unexpected")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(captured);

    fireEvent.click(screen.getByRole("button", { name: "Review baseline replacement" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(captured);
    fireEvent.click(screen.getByRole("button", { name: "Review baseline replacement" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve replacement" }));
    expect(JSON.parse(localStorage.getItem(key)!).hashes["AGENTS.md"]).not.toBe(captured.hashes["AGENTS.md"]);

    files.delete("default/TOOLS.md");
    fireEvent.click(screen.getByRole("button", { name: "Scan again" }));
    const toolsRow = await screen.findByRole("row", { name: /^TOOLS\.md/ });
    expect(within(toolsRow).getByText("Missing")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Profile" }), { target: { value: "ops" } });
    fireEvent.click(screen.getByRole("button", { name: "Scan profile" }));
    expect(await screen.findByText("Untracked")).toBeInTheDocument();
    expect(call).toHaveBeenLastCalledWith("agents.files.get", { agentId: "ops", name: "MEMORY.md" });
    expect(localStorage.length).toBe(1);
  });

  it("labels malformed replies inaccessible and waits for a complete scan before baseline approval", async () => {
    const { client, files } = gateway();
    files.set("default/SOUL.md", { file: {} });
    files.set("default/TOOLS.md", { file: { missing: true, content: "Conflicting file status" } });
    render(<ProfileHealthPanel client={client} status="connected" gatewayUrl={gatewayUrl} gatewayFileReads agents={agents} />);
    fireEvent.click(screen.getByRole("button", { name: "Scan profile" }));
    expect(await screen.findAllByText("Inaccessible")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Review baseline" })).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("keeps unavailable connections distinct from a missing file", () => {
    const { client, call } = gateway();
    const props = { client, gatewayUrl, agents };
    const { rerender } = render(<ProfileHealthPanel {...props} status="connected" gatewayFileReads={false} />);
    expect(screen.getByText("Profile file reads are unavailable on this connection.")).toBeInTheDocument();
    rerender(<ProfileHealthPanel {...props} status="disconnected" gatewayFileReads />);
    expect(screen.getByText("Connect to the gateway to scan profile files.")).toBeInTheDocument();
    expect(call).not.toHaveBeenCalled();
  });
});
