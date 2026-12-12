import React, { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HQSidebar, type HQSidebarTab } from "@/features/office/components/HQSidebar";

afterEach(cleanup);

function Office({ pending = 0, connected = true, hr = false }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<HQSidebarTab>("inbox");
  return (
    <HQSidebar
      open={open}
      activeTab={tab}
      inboxCount={0}
      onToggle={() => setOpen(value => !value)}
      onTabChange={setTab}
      onOpenMarketplace={vi.fn()}
      inboxPanel="Messages"
      historyPanel="Past runs"
      kanbanPanel="Board"
      playbooksPanel="Scheduled"
      analyticsPanel="Usage"
      operationsPanels={{
        decisions: { label: "Decisions", count: pending, content: "Waiting for review" },
        hr: hr ? { label: "HR Office", content: "Human Resources" } : undefined,
        team: connected ? { label: "Team runs", content: "Assignments" } : undefined,
      }}
    />
  );
}

it("opens the pending queue directly, tracks its count, and removes unavailable panels", () => {
  const { rerender } = render(<Office pending={2} />);
  expect(screen.queryByRole("tabpanel")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Review pending decisions \(2\)/ }));
  expect(screen.getByRole("tabpanel").textContent).toBe("Waiting for review");
  rerender(<Office />);
  expect(screen.queryByRole("button", { name: /Review pending decisions/ })).toBeNull();
  fireEvent.keyDown(screen.getByRole("tab", {name: "Decisions"}), {key: "ArrowRight"});
  expect(screen.getByRole("tabpanel").textContent).toBe("Assignments");
  rerender(<Office connected={false} />);
  expect(screen.queryByRole("tab", {name: "Team runs"})).toBeNull();
  expect(screen.getByRole("tabpanel").textContent).toBe("Messages");
});

it("opens the HR workspace only while the connected gateway offers it", () => {
  const { rerender } = render(<Office hr />);
  fireEvent.click(screen.getByRole("button", { name: "Open headquarters sidebar" }));
  fireEvent.click(screen.getByRole("tab", { name: "HR Office" }));
  expect(screen.getByRole("tabpanel", { name: "HR Office" }).textContent).toBe("Human Resources");
  rerender(<Office />);
  expect(screen.queryByRole("tab", { name: "HR Office" })).toBeNull();
  expect(screen.getByRole("tabpanel", { name: "Inbox" }).textContent).toBe("Messages");
});

it("preserves board navigation and the analytics rail", () => {
  render(<Office />);
  fireEvent.click(screen.getByRole("button", { name: "Open headquarters sidebar" }));
  fireEvent.click(screen.getByRole("tab", {name: "Kanban"}));
  expect(screen.getByRole("tabpanel").textContent).toBe("Board");
  fireEvent.click(screen.getByRole("button", {name: "Open analytics sidebar"}));
  expect(screen.getByRole("tabpanel").textContent).toBe("Usage");
  fireEvent.click(screen.getByRole("button", {name: "Back To HQ"}));
  expect(screen.getByRole("tabpanel").textContent).toBe("Messages");
});
