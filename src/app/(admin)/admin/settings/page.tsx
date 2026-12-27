import { SettingsWorkspace } from "@/components/admin/settings";
import { AdminPreviewNotice } from "@/components/admin/ui/admin-preview-notice";

export default function AdminSettingsPage() {
  return (
    <>
      <AdminPreviewNotice moduleName="Platform Settings & Policies" />
      <SettingsWorkspace />
    </>
  );
}
