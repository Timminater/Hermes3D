import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useLiveSubagentCounts } from "@/features/office/hooks/useLiveSubagentCounts";
import type { EventFrame, GatewayGapInfo, GatewayStatus } from "@/lib/gateway/GatewayClient";

it("scopes live counts by session and clears them when the event stream is lost", () => {
  const events = new Set<(value: EventFrame) => void>();
  const gaps = new Set<(info: GatewayGapInfo) => void>();
  const statuses = new Set<(value: GatewayStatus) => void>();
  const client = {
    onEvent: (fn: (value: EventFrame) => void) => { events.add(fn); return () => { events.delete(fn); }; },
    onGap: (fn: (info: GatewayGapInfo) => void) => { gaps.add(fn); return () => { gaps.delete(fn); }; },
    onStatus: (fn: (value: GatewayStatus) => void) => {
      statuses.add(fn);
      fn("connected");
      return () => { statuses.delete(fn); };
    },
  };
  const { result, unmount } = renderHook(() => useLiveSubagentCounts(client, true));
  const send = (sessionKey: string, count: unknown) => events.forEach((fn) => fn({
    type: "event", event: "office.subagents", payload: { sessionKey, count },
  }));
  const first = "agent:main:main";
  const second = "agent:main:stored-session";
  act(() => { send(first, 1); send(second, 2); });
  expect([...result.current.entries()]).toEqual([[first, 1], [second, 2]]);
  const before = result.current;
  act(() => { send(second, "2"); send(first, 1); });
  expect(result.current).toBe(before);
  act(() => send(first, 0));
  expect([...result.current.entries()]).toEqual([[second, 2]]);
  act(() => gaps.forEach((fn) => fn({ expected: 4, received: 7 })));
  expect(result.current.size).toBe(0);
  act(() => send(second, 1));
  act(() => statuses.forEach((fn) => fn("disconnected")));
  act(() => send(first, 7));
  expect(result.current.size).toBe(0);
  act(() => statuses.forEach((fn) => fn("connected")));
  expect(result.current.size).toBe(0);
  act(() => send(first, 1));
  expect([...result.current.entries()]).toEqual([[first, 1]]);
  unmount();
  expect(events.size + gaps.size + statuses.size).toBe(0);
});
