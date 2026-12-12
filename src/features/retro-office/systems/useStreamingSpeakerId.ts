"use client";

import { useState } from "react";

// Keep the floor with the same speaker until their stream ends.
export function useStreamingSpeakerId(agentIds: readonly string[]): string | null {
  const [held, setHeld] = useState<string | null>(null);
  const speaker = held && agentIds.includes(held) ? held : agentIds[0] ?? null;
  if (speaker !== held) setHeld(speaker);
  return speaker;
}
