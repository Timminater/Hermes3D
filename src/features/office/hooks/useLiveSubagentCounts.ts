import { useMemo, useSyncExternalStore } from "react";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";

const EMPTY_COUNTS: ReadonlyMap<string, number> = new Map();
const emptySnapshot = () => EMPTY_COUNTS;
const subscribeWhenDisabled = () => () => {};

type SubagentEventClient = Pick<GatewayClient, "onEvent" | "onGap" | "onStatus">;

export const useLiveSubagentCounts = (client: SubagentEventClient, enabled: boolean) => {
  const store = useMemo(() => {
    if (!enabled) return { subscribe: subscribeWhenDisabled, getSnapshot: emptySnapshot };
    let counts = EMPTY_COUNTS;
    return {
      getSnapshot: () => counts,
      subscribe: (notify: () => void) => {
        const reset = () => {
          if (counts.size === 0) return;
          counts = EMPTY_COUNTS;
          notify();
        };
        let connected = false;
        const offStatus = client.onStatus((status) => {
          connected = status === "connected";
          if (!connected) reset();
        });
        const offGap = client.onGap(reset);
        const offEvent = client.onEvent((event) => {
          if (!connected || event.event !== "office.subagents" || !event.payload || typeof event.payload !== "object") return;
          const { sessionKey, count } = event.payload as { sessionKey?: unknown; count?: unknown };
          if (typeof sessionKey !== "string" || !sessionKey || typeof count !== "number" ||
            !Number.isSafeInteger(count) || count < 0 || count === (counts.get(sessionKey) ?? 0)) return;
          const next = new Map(counts);
          if (count > 0) next.set(sessionKey, count);
          else next.delete(sessionKey);
          counts = next;
          notify();
        });
        return () => {
          offEvent();
          offGap();
          offStatus();
          counts = EMPTY_COUNTS;
        };
      },
    };
  }, [client, enabled]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, emptySnapshot);
};
