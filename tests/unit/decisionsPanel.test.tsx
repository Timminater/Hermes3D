import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PendingExecApproval } from "@/features/agents/approvals/types";
import { DecisionsPanel } from "@/features/office/components/panels/DecisionsPanel";

const approvals: PendingExecApproval[] = [
  {
    id: '["old-session","prompt-1"]',
    agentId: "default",
    sessionKey: "old-session",
    command: "Review changes",
    cwd: "/example",
    host: "gateway",
    security: null,
    ask: null,
    resolvedPath: null,
    createdAtMs: 1,
    expiresAtMs: 10_000,
    decisions: ["deny"],
    resolving: false,
    error: "Gateway rejected the previous response.",
  },
  {
    id: '["another-session","prompt-1"]',
    agentId: null,
    sessionKey: "another-session",
    command: "Publish draft",
    cwd: null,
    host: null,
    security: null,
    ask: null,
    resolvedPath: null,
    createdAtMs: 1,
    expiresAtMs: 10_000,
    decisions: ["allow-once", "deny"],
    resolving: false,
    error: null,
  },
];

const agents = [{ agentId: "default", name: "Main profile", sessionKey: "new-session" }];

describe("Decisions panel", () => {
  afterEach(cleanup);

  it("shows approvals across sessions, including hidden profiles and requests missing agent details", () => {
    const onResolve = vi.fn();
    const onProfileVisibilityChange = vi.fn(() => true);
    render(<DecisionsPanel
      approvals={approvals}
      agents={agents}
      status="connected"
      approvalsSupported
      hiddenProfileIds={new Set(["default"])}
      onResolve={onResolve}
      onProfileVisibilityChange={onProfileVisibilityChange}
    />);

    const queue = screen.getByRole("region", { name: "Pending approvals" });
    const [oldSession, unknownAgent] = within(queue).getAllByRole("listitem");
    expect(within(oldSession).getByText("Main profile (default)")).toBeInTheDocument();
    expect(within(oldSession).getByText("old-session")).toBeInTheDocument();
    expect(within(oldSession).getByRole("alert")).toHaveTextContent("Gateway rejected");
    expect(within(oldSession).queryByRole("button", { name: /allow/i })).toBeNull();
    expect(within(unknownAgent).getByText("Unassigned")).toBeInTheDocument();
    expect(within(unknownAgent).getByText("another-session")).toBeInTheDocument();
    expect(onResolve).not.toHaveBeenCalled();
    fireEvent.click(within(unknownAgent).getByRole("button", { name: /allow once/i }));
    expect(onResolve).toHaveBeenCalledExactlyOnceWith(approvals[1].id, "allow-once");

    const visibility = screen.getByRole("checkbox", { name: /show main profile/i });
    expect(visibility).not.toBeChecked();
    fireEvent.click(visibility);
    expect(onProfileVisibilityChange).toHaveBeenCalledExactlyOnceWith("default", true);
  });

  it("distinguishes an empty queue, an unsupported runtime and a disconnected gateway", () => {
    const props = {
      approvals: [],
      agents,
      hiddenProfileIds: new Set<string>(),
      onResolve: vi.fn(),
      onProfileVisibilityChange: vi.fn(() => false),
    };
    const { rerender } = render(<DecisionsPanel {...props} status="connected" approvalsSupported />);
    expect(screen.getByRole("status")).toHaveTextContent("No pending approvals received");

    rerender(<DecisionsPanel {...props} status="connected" approvalsSupported={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("Approvals are unavailable on this runtime");

    rerender(<DecisionsPanel {...props} status="disconnected" approvalsSupported />);
    expect(screen.getByRole("status")).toHaveTextContent("Connect to the gateway to receive approvals");
    fireEvent.click(screen.getByRole("checkbox", { name: /show main profile/i }));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save office visibility");
  });
});
