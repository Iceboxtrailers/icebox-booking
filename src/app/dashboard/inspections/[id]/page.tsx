import { notFound, redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { fileStoreMode } from "@/lib/providers/sharepoint";
import { InspectionError } from "@/lib/inspections/service";
import { flowView } from "@/lib/inspections/view";
import { InspectionFlow } from "@/components/inspections/InspectionFlow";

export const dynamic = "force-dynamic";

export default async function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login?callbackUrl=/dashboard/inspections");
  const mode = fileStoreMode();
  if (!mode) notFound();
  const { id } = await params;
  const view = await flowView(id).catch((error: unknown) => {
    if (error instanceof InspectionError && error.status === 404) return null;
    throw error;
  });
  if (!view) notFound();
  return <InspectionFlow initial={view} role={admin.role} simulated={mode === "local"} />;
}
