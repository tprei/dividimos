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
    "\\x9e93c417adca97a1be84535e3e5b57b37fe8945089ebc13aec67e76ca38cf37050665643103af43e478d98f5feb5aed00e8098cb83b230798617c5badcdafbf06ca119630acde9212d22bd43f2470a09776b4fe0eb6bcec3197f20f3721baf94e2911591d58d003d6915499d4fe38cf7606aeeb197a28cbc5fd8c7ed7090a3abf5201a14b9b623e321047f18ffb072c7a5a418f05abe44e3454baf0a333c8da66ceb29321bfd2b14ff6ed321ecc19ba2fedf67ab4d804ac4775255377f1a4b996de5fb515c48515b211d",
};

/** João on 14 bills of a trip, as counted on December 28. */
export const floripaClaim = {
  ...churrascoClaim,
  guestId: "guest-joao",
  groupId: "floripa",
  sealedPreview:
    "\\xaaa3562683461d655acdfcf340c6f99c08314d70cc8f4996ba4495f26c6e4df435f31d33b4e175dde5e21ca53b7d6f836d640c06c52170419997ae6ff1d198c69523b2c73f77d34ff85f21e4e83122e476d6c22908b882672443a6e105e3d335378ea4bf3e0e30de5fcf4acc859c198c6bad72c8878f79ce10f75585be3891160b8ac4b5affcadc798bc0dd3759136b1d825875345f839718a729e57c481ba8221fcd6b60c3d9fc586671f36f7af6f9ff889972b3b1baf53f1",
};

export const settledClaim = {
  ...floripaClaim,
  sealedPreview:
    "\\xbaa03190f6d8d33400a3f3be47d7a5b5ca479f4bd2c1109c3de283873a7d845b670ff0af788dfc9d487d91acda3a62ca0e35924b0d4fef4032383b9791b4ee04f5214429065ce776439216fbf9e0324d001ae3bbd5f0f32ae57c356a2f6f8e4b390cd0e566e445adf68a456cb096155fd179e6ae4c2784cff81b3a1d55ec4f12430d9bd71035359b8252273126dfa0415d7343dc730f67a2f277fb7a7c2697ccec8e4c39d0e7efc01048876e49a90c604e5be2e88b",
};

export function visitLink(address: string): void {
  window.history.replaceState(window.history.state, "", address);
}
