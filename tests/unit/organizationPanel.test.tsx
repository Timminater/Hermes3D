import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OrganizationPanel } from "@/features/office/organization/OrganizationPanel";
import type { OfficeOrganization } from "@/features/office/organization/organizationState";

afterEach(cleanup);

const organization: OfficeOrganization = {
  revision: 1,
  departments: [{ id: "design", name: "Design", leadId: "lead" }],
  members: [
    { agentId: "lead", departmentId: "design", managerId: null, role: "Lead" },
    { agentId: "one", departmentId: "design", managerId: "lead", role: "Designer" },
  ],
};
const agents = [{ agentId: "lead", name: "Alice" }, { agentId: "one", name: "Bob" }];

it("edits roles and disables a manager that would introduce a cycle", async () => {
  const save = vi.fn(async () => {});
  render(<OrganizationPanel organization={organization} agents={agents} deskAgentIds={new Set()} desks={null}
    deskAssignments={{}} onSaveOrganization={save} onSaveDeskAssignments={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit organization" }));
  expect(screen.getByLabelText("Reports to").querySelector("option[value=one]")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Creative lead" } });
  fireEvent.click(screen.getByRole("button", { name: "Save organization" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ ...organization, members: [
    { ...organization.members[0], role: "Creative lead" }, organization.members[1],
  ] }));
});

it("requires a fresh preview and explicit confirmation in the Standard placement inventory", async () => {
  const save = vi.fn(async () => {});
  const props = {
    organization, agents, deskAgentIds: new Set(["lead", "one"]),
    deskAssignments: { first: "lead" }, onSaveOrganization: vi.fn(), onSaveDeskAssignments: save,
  };
  const desks = [{ _uid: "first", x: 0, y: 0 }, { _uid: "second", x: 10, y: 10 }];
  const { rerender } = render(<OrganizationPanel {...props} desks={desks} />);
  fireEvent.click(screen.getByRole("button", { name: "Preview desk assignments" }));
  expect(screen.getByText("Desk 2")).toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
  rerender(<OrganizationPanel {...props} desks={null} />);
  expect(screen.getByRole("button", { name: "Preview desk assignments" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Confirm and save desks" })).toBeNull();
  rerender(<OrganizationPanel {...props} desks={desks} />);
  fireEvent.click(screen.getByRole("button", { name: "Preview desk assignments" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm and save desks" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith([{ deskUid: "second", deskNumber: 2, agentId: "one" }], 1));
  expect(await screen.findByText("Desk assignments saved.")).toBeInTheDocument();
});
