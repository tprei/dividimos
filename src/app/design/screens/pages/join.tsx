import JoinLoading from "@/app/join/[token]/loading";
import { JoinActions } from "@/account/ui/links/join-actions";
import type { InvitePreview } from "@/groups/domain/invitation";
import { InvitePage } from "@/shared/ui/invite-page";
import { JOIN_TOKEN, LINK_KEY, reveillonInvite, visitLink } from "../sample/invites";
import { marina } from "../sample/people";
import type { RenderedScreen, Screens } from "../screen";

const path = `/join/${JOIN_TOKEN}`;
const address = { path, params: { token: JOIN_TOKEN } };

function joinScreen(userId: string | null, preview: InvitePreview | null): RenderedScreen {
  return {
    ...address,
    shell: "none",
    signedOut: userId === null,
    prepare: () => visitLink(`${path}#${LINK_KEY}`),
    render: () => (
      <InvitePage>
        <JoinActions token={JOIN_TOKEN} userId={userId} preview={preview} />
      </InvitePage>
    ),
  };
}

export const screens: Screens = {
  filled: joinScreen(marina.id, reveillonInvite),
  loading: { ...address, shell: "none", signedOut: true, render: () => <JoinLoading /> },
  "signed-out": joinScreen(null, reveillonInvite),
  invalid: joinScreen(null, null),
};
