import type { InvitePreview } from "@/groups/domain/invitation";

export const LINK_KEY = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc";
export const CLAIM_TOKEN = `gst1_${"q".repeat(43)}`;
export const JOIN_TOKEN = "convite-reveillon";

export const reveillonInvite: InvitePreview = {
  memberCount: 5,
  creatorName: "Duda Lins",
  valid: true,
  groupId: "7c1a4f0e-2b9d-4c55-9a3e-0f6d8b21c4a7",
  currentEpoch: 1,
  sealedKeyring: "\\x00",
  profilePreview: {
    epoch: 1,
    revision: 1,
    ct: "\\x058c8a15ae3a9331dee7f70cb735a4c7de0abfa41e1a9d7149167ea4acdd5df60134ed3dd1ab9a6fbbdb2d07f2916d2f4d0f12ae0b711b6410bd9618e4f5f354f7e3b63895bb2fe58479cc7715f7712b919fbe880c8960df0391e1081fceda54447e8f370767718a62532e",
  },
};

export const churrascoClaim = {
  status: "ready",
  guestId: "guest-marina",
  versionNo: 1,
  groupId: "churrasco",
  currentEpoch: 1,
  sealedKeyring: "\\x00",
  sealedPreview:
    "\\xee2d1ae856f056219d88ba038de3127898816cda66c37e5f2861b70fb79c92651841eb8ec7276a58105cd773f987880e6e3ad1dc89595bbbd27d85e30db8bceeb1c5262498181c66ac87f6002e5d055080cf0c84b5dfc93b233db0a70f659e354bf2b1c80acabdf7b6bfd3e4cc235ae63935b0827cbcd458362664501f7d783c2e1f78a44e5e853cdc70514262e2e35557e5",
};

export function visitLink(address: string): void {
  window.history.replaceState(window.history.state, "", address);
}
