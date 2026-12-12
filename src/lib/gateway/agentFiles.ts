import type { AgentFileName } from "@/lib/agents/agentFiles";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";

type AgentsFilesGetResponse = {
  workspace?: unknown;
  file?: { missing?: unknown; content?: unknown; path?: unknown };
};

const resolveAgentId = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error("agentId is required.");
  }
  return trimmed;
};

export const readGatewayAgentFile = async (params: {
  client: GatewayClient;
  agentId: string;
  name: AgentFileName;
  requireConfirmedFile?: boolean;
}): Promise<{ exists: boolean; content: string; path: string | null; workspace: string | null }> => {
  const agentId = resolveAgentId(params.agentId);
  const response = await params.client.call<AgentsFilesGetResponse>("agents.files.get", {
    agentId,
    name: params.name,
  });
  const file = response?.file;
  const fileRecord = file && typeof file === "object" ? (file as Record<string, unknown>) : null;
  if (params.client.getLastHello?.()?.adapterType === "hermes-agent" &&
      (typeof fileRecord?.missing !== "boolean" || typeof fileRecord.content !== "string")) {
    throw new Error("Hermes returned an invalid profile file.");
  }
  if (params.requireConfirmedFile) {
    const confirmedMissing = fileRecord?.missing === true &&
      (fileRecord.content === undefined || fileRecord.content === "");
    const confirmedPresent = (fileRecord?.missing === false || fileRecord?.missing === undefined) &&
      typeof fileRecord?.content === "string";
    if ((!confirmedMissing && !confirmedPresent) ||
        (fileRecord?.name !== undefined && fileRecord.name !== params.name)) {
      throw new Error("The gateway returned an invalid profile file.");
    }
  }
  const missing = fileRecord?.missing === true;
  const content =
    fileRecord && typeof fileRecord.content === "string" ? fileRecord.content : "";
  const path =
    fileRecord && typeof fileRecord.path === "string" ? fileRecord.path : null;
  const workspace =
    typeof response?.workspace === "string" ? response.workspace : null;
  return { exists: !missing, content, path, workspace };
};

export const writeGatewayAgentFile = async (params: {
  client: GatewayClient;
  agentId: string;
  name: AgentFileName;
  content: string;
}) => {
  const agentId = resolveAgentId(params.agentId);
  const hello = params.client.getLastHello?.();
  if (hello?.adapterType === "hermes-agent" && !hello.features?.methods?.includes("agents.files.set")) {
    throw new Error("Install and enable the Hermes3D profile file extension on the Hermes backend to edit this profile.");
  }
  await params.client.call("agents.files.set", { agentId, name: params.name, content: params.content });
  if (hello && params.client.getLastHello?.() !== hello) throw new Error("Gateway connection changed before the profile file could be verified.");
  const saved = await readGatewayAgentFile(params);
  if (!saved.exists || saved.content !== params.content) throw new Error(`${params.name} readback did not match the saved text.`);
  return saved;
};

export const writeGatewayAgentFiles = async (params: {
  client: GatewayClient;
  agentId: string;
  files: Partial<Record<AgentFileName, string>>;
}): Promise<void> => {
  const agentId = resolveAgentId(params.agentId);
  const entries = Object.entries(params.files).filter(
    (entry): entry is [AgentFileName, string] => typeof entry[1] === "string"
  );
  for (const [name, content] of entries) {
    await writeGatewayAgentFile({ client: params.client, agentId, name, content });
  }
};
