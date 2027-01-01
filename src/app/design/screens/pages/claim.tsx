import { stageLinkAuthHandoff } from "@/account/infrastructure/sign-in-handoff";
import { ClaimPageClient } from "@/account/ui/links/claim-page-client";
import { InvitePage } from "@/shared/ui/invite-page";
import {
  churrascoClaim,
  CLAIM_TOKEN,
  floripaClaim,
  LINK_KEY,
  oldFloripaClaim,
  refundedClaim,
  settledClaim,
  visitLink,
} from "../sample/invites";
import type { RenderedScreen, Screens } from "../screen";

const fragment = `${CLAIM_TOKEN}~${LINK_KEY}`;

function claimScreen(screen: Partial<RenderedScreen>): RenderedScreen {
  return {
    path: "/claim",
    shell: "none",
    render: () => (
      <InvitePage>
        <ClaimPageClient />
      </InvitePage>
    ),
    ...screen,
  };
}

function returnFromSignIn(): void {
  stageLinkAuthHandoff({ kind: "claim", credential: { token: CLAIM_TOKEN, linkKey: LINK_KEY } });
  visitLink("/claim?handoff=1");
}

export const screens: Screens = {
  filled: claimScreen({ prepare: returnFromSignIn, answers: { resolve_ledger_guest_claim: churrascoClaim } }),
  empty: claimScreen({ signedOut: true, prepare: () => visitLink("/claim") }),
  loading: claimScreen({ signedOut: true, prepare: () => visitLink(`/claim#${fragment}`) }),
  "signed-out": claimScreen({
    signedOut: true,
    prepare: () => visitLink(`/claim#${fragment}`),
    answers: { resolve_ledger_guest_claim: churrascoClaim },
  }),
  several: claimScreen({
    signedOut: true,
    prepare: () => visitLink(`/claim#${fragment}`),
    answers: { resolve_ledger_guest_claim: floripaClaim },
  }),
  settled: claimScreen({ prepare: returnFromSignIn, answers: { resolve_ledger_guest_claim: settledClaim } }),
  changed: claimScreen({ prepare: returnFromSignIn, answers: { resolve_ledger_guest_claim: oldFloripaClaim } }),
  refunded: claimScreen({ prepare: returnFromSignIn, answers: { resolve_ledger_guest_claim: refundedClaim } }),
  taken: claimScreen({
    signedOut: true,
    prepare: () => visitLink(`/claim#${fragment}`),
    answers: { resolve_ledger_guest_claim: { status: "already_claimed" } },
  }),
};
