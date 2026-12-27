import { Suspense } from "react";
import { SettingsWorkspace } from "@/components/admin/settings";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { loadPlatformSettingsState } from "@/lib/settings-service";

async function SettingsLoader() {
  const { policies, coreRules } = await loadPlatformSettingsState();

  return (
    <SettingsWorkspace
      initialPolicies={policies}
      initialCoreRules={coreRules}
    />
  );
}

export default function AdminSettingsPage() {
  return (
    <Suspense
      fallback={
        <AdminLoadingState label="Loading platform settings & governance policies..." />
      }
    >
      <SettingsLoader />
    </Suspense>
  );
}
