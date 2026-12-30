import type { Metadata } from "next";
import { ClaimPageClient } from "@/account/ui/links/claim-page-client";
import { InvitePage } from "@/shared/ui/invite-page";

// Token-blind: the credential lives only in the URL fragment, which never
// reaches the server. This route performs no DB lookup and renders no guest,
// expense, or token data. `force-dynamic` keeps it out of the static cache.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: { absolute: "Te colocaram numa conta" },
  description: "Confirma sua parte e acerta no Pix.",
};

export default function ClaimPage() {
  return (
    <InvitePage>
      <ClaimPageClient />
    </InvitePage>
  );
}
