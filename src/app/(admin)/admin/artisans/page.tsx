import { redirect } from "next/navigation";

export default async function AdminArtisansPage({
  searchParams,
}: {
  searchParams: Promise<{ review?: string; kyc?: string }>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams({ view: "artisans" });
  if (params.review) query.set("review", params.review);
  if (params.kyc) query.set("kyc", params.kyc);
  redirect(`/admin/user-management?${query.toString()}`);
}
