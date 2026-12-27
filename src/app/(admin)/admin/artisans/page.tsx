import { redirect } from "next/navigation";

export default function AdminArtisansPage() {
  redirect("/admin/user-management?view=artisans");
}
