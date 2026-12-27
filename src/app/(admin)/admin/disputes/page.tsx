import { redirect } from "next/navigation";

export default function AdminDisputesPage() {
  redirect("/admin/support?view=disputes");
}
