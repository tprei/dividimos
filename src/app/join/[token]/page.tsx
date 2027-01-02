import type { Metadata } from "next";
import { JoinActions } from "@/account/ui/links/join-actions";
import { parseInvitePreview } from "@/account/ui/links/invite-preview";
import { createClient } from "@/shared/backend/supabase-server";
import { InvitePage } from "@/shared/ui/invite-page";

// Chats show this under the link. The group's name can't be here: only the fragment opens it.
export const metadata: Metadata = {
  title: { absolute: "Te convidaram pra um grupo" },
  description: "Racha a conta e cada um paga sua parte no Pix.",
  robots: { index: false },
};

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createClient();

  const { data: previewData, error: previewError } = await supabase.rpc("preview_invite_link", {
    p_token: token,
    p_preview_version: 1,
  });

  if (previewError) {
    throw new Error(`preview_invite_link failed: ${previewError.message}`);
  }

  const { data: claimsData } = await supabase.auth.getClaims();

  // An invalid invite goes through JoinActions too: it takes the link key out of the address bar.
  return (
    <InvitePage>
      <JoinActions
        key={token}
        token={token}
        userId={claimsData?.claims?.sub ?? null}
        preview={parseInvitePreview(previewData)}
      />
    </InvitePage>
  );
}
