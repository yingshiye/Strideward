import type { Metadata } from "next";
import { SignupForm } from "@/components/features/SignupForm";
import { brand } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Create account — ${brand.productName}`,
};

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const { code } = await searchParams;
  return <SignupForm inviteCode={typeof code === "string" ? code : null} />;
}
