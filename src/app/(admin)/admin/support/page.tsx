import { SupportWorkspace } from "@/components/admin/support";
import { AdminPreviewNotice } from "@/components/admin/ui/admin-preview-notice";

export default function AdminSupportPage() {
  return (
    <>
      <AdminPreviewNotice moduleName="Support Desk" />
      <SupportWorkspace />
    </>
  );
}
