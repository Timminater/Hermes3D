import { t } from "@/i18n";

import { AGENT_FILE_NAMES, type AgentFileName } from "@/lib/agents/agentFiles";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import { readGatewayAgentFile } from "@/lib/gateway/agentFiles";

export type ProfileFileObservation =
  | { kind: "present"; hash: string }
  | { kind: "missing" | "inaccessible" };

export type ProfileFileScan = Record<AgentFileName, ProfileFileObservation>;

export type ProfileHealthBaseline = {
  approvedAt: number;
  hashes: Record<AgentFileName, string | null>;
};

export type ProfileFileStatus =
  | "matches"
  | "missing"
  | "changed"
  | "unexpected"
  | "untracked"
  | "inaccessible";

const SHA256_HEX = /^[a-f0-9]{64}$/;

export async function hashProfileHealthText(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function scanProfileFiles(client: GatewayClient, agentId: string): Promise<ProfileFileScan> {
  const hello = client.getLastHello();
  const results = await Promise.all(AGENT_FILE_NAMES.map(async (name): Promise<[AgentFileName, ProfileFileObservation]> => {
    try {
      const file = await readGatewayAgentFile({ client, agentId, name, requireConfirmedFile: true });
      if (!file.exists) return [name, { kind: "missing" }];
      return [name, { kind: "present", hash: await hashProfileHealthText(file.content) }];
    } catch {
      return [name, { kind: "inaccessible" }];
    }
  }));
  if (client.getLastHello() !== hello) throw new Error(t("The gateway connection changed during the scan."));
  return Object.fromEntries(results) as ProfileFileScan;
}

export function profileFileStatus(
  observation: ProfileFileObservation,
  expected: string | null | undefined,
): ProfileFileStatus {
  if (observation.kind !== "present") return observation.kind;
  if (expected === undefined) return "untracked";
  if (expected === null) return "unexpected";
  return observation.hash === expected ? "matches" : "changed";
}

export function createProfileHealthBaseline(scan: ProfileFileScan, approvedAt: number): ProfileHealthBaseline | null {
  const hashes = {} as ProfileHealthBaseline["hashes"];
  for (const name of AGENT_FILE_NAMES) {
    const file = scan[name];
    if (file.kind === "inaccessible") return null;
    hashes[name] = file.kind === "present" ? file.hash : null;
  }
  return { approvedAt, hashes };
}

export function parseProfileHealthBaseline(json: string | null): ProfileHealthBaseline | null {
  if (json === null) return null;
  const baseline = JSON.parse(json) as Partial<ProfileHealthBaseline> | null;
  const { approvedAt, hashes } = baseline ?? {};
  if (
    typeof approvedAt !== "number" || !Number.isFinite(approvedAt) || approvedAt <= 0 ||
    Number.isNaN(new Date(approvedAt).getTime()) ||
    !hashes || typeof hashes !== "object" || Object.keys(hashes).length !== AGENT_FILE_NAMES.length ||
    AGENT_FILE_NAMES.some((name) => {
      const hash = hashes[name];
      return hash !== null && (typeof hash !== "string" || !SHA256_HEX.test(hash));
    })
  ) {
    throw new Error(t("The stored baseline is invalid."));
  }
  return { approvedAt, hashes };
}
