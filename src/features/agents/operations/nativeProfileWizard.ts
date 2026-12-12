import { t } from "@/i18n";
import { createGatewayAgent } from "@/lib/gateway/agentConfig";
import { writeGatewayAgentFiles } from "@/lib/gateway/agentFiles";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";

export type CreatedNativeProfile = { scope: string; requestedName: string; agentId: string; workspace: string };

export const writeNativeWizardIdentity = async (params: {
  client: GatewayClient;
  name: string;
  content: string;
  pending: { current: CreatedNativeProfile | null };
}): Promise<{ id: string }> => {
  const { client, pending } = params;
  const hello = client.getLastHello();
  const methods = hello?.features?.methods;
  const scope = hello?.nativeOperationScope;
  if (!scope || !methods?.includes("agents.files.set")) {
    throw new Error(t("Install and enable the Hermes3D profile file extension before starting the profile wizard."));
  }
  const requestedName = params.name.trim();
  let profile = pending.current;
  if (profile?.scope === scope && profile.requestedName === requestedName) {
    const roster = await client.call<{ agents: Array<{ id: string; workspace: string }> }>("agents.list", {});
    if (!roster.agents.some((agent) => agent.id === profile?.agentId && agent.workspace === profile.workspace)) {
      throw new Error(t("Unable to verify the profile created by this wizard. Refresh the Hermes profile roster."));
    }
  } else {
    if (!methods.includes("agents.create")) throw new Error(t("This Hermes connection cannot create profiles."));
    const created = await createGatewayAgent({ client, name: requestedName });
    if (typeof created.workspace !== "string") throw new Error(t("Hermes did not confirm the new profile's workspace."));
    profile = { scope, requestedName, agentId: created.id, workspace: created.workspace };
    pending.current = profile;
  }
  if (client.getLastHello() !== hello) throw new Error(t("The Hermes connection changed during profile creation. Reconnect and retry."));
  await writeGatewayAgentFiles({ client, agentId: profile.agentId, files: { "IDENTITY.md": params.content } });
  return { id: profile.agentId };
};
