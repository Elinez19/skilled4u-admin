import { ReviewsWorkspace } from "@/components/admin/reviews";
import { AdminPreviewNotice } from "@/components/admin/ui/admin-preview-notice";

export default function AdminReviewsPage() {
  return (
    <>
      <AdminPreviewNotice moduleName="Reviews Moderation" />
      <ReviewsWorkspace />
    </>
  );
}
