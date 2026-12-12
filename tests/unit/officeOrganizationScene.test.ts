import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useOfficeOrganization } from "@/features/office/organization/useOfficeOrganization";
import { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import { defaultStudioSettings, sanitizeStudioSettings } from "@/lib/studio/settings";

it("keeps the same gateway’s department rooms through reconnect without enabling offline edits", async () => {
  const url = "http://localhost:9119";
  const organization = { revision: 1, departments: [{ id: "art", name: "Art", leadId: null }], members: [] };
  const settings = sanitizeStudioSettings({ ...defaultStudioSettings(), organizations: { [url]: organization } });
  const updateSettings = vi.fn(async () => ({ settings }));
  const coordinator = new StudioSettingsCoordinator({ fetchSettings: async () => ({ settings }), updateSettings }, 0);
  const { result, rerender } = renderHook(({ endpoint, connected }) =>
    useOfficeOrganization(endpoint, connected, coordinator), { initialProps: { endpoint: url, connected: true } });
  await waitFor(() => expect(result.current.sceneOrganization).toEqual(organization));
  const rooms = result.current.sceneOrganization;
  rerender({ endpoint: "http://127.0.0.1:9119", connected: false });
  expect(result.current.sceneOrganization).toBe(rooms);
  expect(result.current.key).toBeNull();
  expect(result.current.organization.departments).toEqual([]);
  await expect(result.current.save(organization)).rejects.toThrow("Connect to a gateway");
  expect(updateSettings).not.toHaveBeenCalled();
  rerender({ endpoint: "http://other.example:9119", connected: false });
  expect(result.current.sceneOrganization).toBeUndefined();
});
