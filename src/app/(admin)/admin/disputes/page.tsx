import { DisputesWorkspace } from "@/components/admin/disputes";
import { AdminPreviewNotice } from "@/components/admin/ui/admin-preview-notice";

export default function AdminDisputesPage() {
  return (
    <>
      <AdminPreviewNotice moduleName="Dispute Resolution Desk" />
      <DisputesWorkspace />
    </>
  );
}
