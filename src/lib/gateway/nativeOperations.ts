import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import { GatewayResponseError } from "@/lib/gateway/errors";
import { randomUUID } from "@/lib/uuid";

type Operation = { key: string; board?: string };
const pending = new Map<string, Operation>();
const inFlight = new Map<string, Promise<unknown>>();

const fingerprint = async (value: string): Promise<string> => {
  if (globalThis.crypto?.subtle) {
    const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  // Insecure-context fallback is a storage index only. The server verifies
  // the exact request fingerprint before reusing an existing operation key.
  let first = 2166136261;
  let second = 2246822519;
  for (let i = 0; i < value.length; i++) {
    first = Math.imul(first ^ value.charCodeAt(i), 16777619);
    second = Math.imul(second ^ value.charCodeAt(i), 3266489917);
  }
  return `${value.length}-${first >>> 0}-${second >>> 0}`;
};

/** Retain the same native operation and board when a response was uncertain. */
export const callNativeMutation = async <T>(
  client: GatewayClient,
  method: string,
  input: Record<string, unknown>,
  board?: string,
): Promise<T> => {
  const scope = client.getLastHello()?.nativeOperationScope;
  if (!scope) throw new Error("This Hermes connection does not advertise native mutation support.");
  const index = `hermes3d.native-operation.${await fingerprint(JSON.stringify([scope, method, input]))}`;
  const existing = inFlight.get(index);
  if (existing) return existing as Promise<T>;

  let operation = pending.get(index);
  if (!operation) {
    try {
      const stored = JSON.parse(globalThis.localStorage.getItem(index) ?? "null") as Operation | null;
      if (stored && /^[a-zA-Z0-9_-]{1,128}$/.test(stored.key)) operation = stored;
    } catch { /* Storage is optional; the current tab retains its key. */ }
  }
  operation ??= { key: randomUUID(), ...(board ? { board } : {}) };
  pending.set(index, operation);
  try { globalThis.localStorage.setItem(index, JSON.stringify(operation)); } catch {}
  const clear = () => {
    pending.delete(index);
    try { globalThis.localStorage.removeItem(index); } catch {}
  };
  const promise = client.call<T>(method, {
    ...input, ...(operation.board ? { board: operation.board } : {}), idempotencyKey: operation.key,
  }).then((result) => {
    clear();
    return result;
  }).catch((error: unknown) => {
    if (error instanceof GatewayResponseError && error.code !== "hermes_agent.write_uncertain") clear();
    throw error;
  }).finally(() => inFlight.delete(index));
  inFlight.set(index, promise);
  return promise;
};
