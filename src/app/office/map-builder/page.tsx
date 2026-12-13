import { OfficeBuilderPanel } from "@/features/office/components/OfficeBuilderPanel";
import { createStarterOfficeMap, normalizeOfficeMap } from "@/lib/office/schema";
import { getPublishedOfficeMap, listOfficeVersions } from "@/lib/office/store";

// Read published office data from the runtime state volume on each request.
export const dynamic = "force-dynamic";

const WORKSPACE_ID = "default";
const OFFICE_ID = "hq";

export default function OfficeMapBuilderPage() {
  const fallback = createStarterOfficeMap({
    workspaceId: WORKSPACE_ID,
    officeVersionId: "builder-draft",
    width: 1600,
    height: 900,
  });
  const latest = listOfficeVersions(WORKSPACE_ID, OFFICE_ID)[0];
  const map = normalizeOfficeMap(latest?.mapJson ?? getPublishedOfficeMap(WORKSPACE_ID), fallback);
  return (
    <main className="relative h-screen w-screen overflow-hidden bg-background p-3">
      <OfficeBuilderPanel initialMap={map} initialVersionId={latest?.id} workspaceId={WORKSPACE_ID} officeId={OFFICE_ID} />
    </main>
  );
}
