import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/shared/backend/supabase-server";
import { JoinActions } from "@/account/ui/links/join-actions";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { parseInvitePreview } from "@/account/ui/links/invite-preview";

export default async function JoinPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const supabase = await createClient();

  const { data: previewData, error: previewError } = await supabase.rpc("preview_invite_link", {
    p_token: token,
    p_preview_version: 1,
  });

  if (previewError) {
    throw new Error(`preview_invite_link failed: ${previewError.message}`);
  }

  const preview = parseInvitePreview(previewData);
  const isInvalid = preview === null || !preview.valid;

  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub ?? null;

  return (
    <div className="mx-auto w-full max-w-lg px-4 py-6">
      <Link href="/" aria-label="Voltar ao início" className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "mb-6")}>
        <ArrowLeft className="size-5" />
      </Link>
      <section className="rounded-2xl border border-border bg-card p-6">
        {isInvalid ? (
          // Keep JoinActions mounted: it removes the link key from the address bar even when the invite is invalid.
          <JoinActions key={token} token={token} userId={userId} preview={null} />
        ) : (
          <div className="flex min-w-0 flex-col items-center text-center">
            <JoinActions key={token} token={token} userId={userId} preview={preview} />
          </div>
        )}
      </section>
    </div>
  );
}
