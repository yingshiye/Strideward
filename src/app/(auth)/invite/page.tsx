import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { InviteForm } from "@/components/features/auth/InviteForm";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { brand } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Invite code — ${brand.productName}`,
};

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const { code } = await searchParams;
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: activation } = await supabase.from("account_activation").select("user_id").eq("user_id", user.id).maybeSingle();
  if (activation) redirect("/today");

  return <InviteForm email={user.email ?? null} initialCode={typeof code === "string" ? code : null} />;
}
