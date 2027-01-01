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
    "\\x1e487249f83661a7e2a5bc73819b9340197b0203e31c2f72232cdb377609dd9bfdf4f69bff8e60f94dedf01156ffa500357ff3e7de3105bcf7da2776933232c10e54c7ee950beffa6cf65e580e61b426a0715a4aa6bb088d6a74bf7e86e0af2ba9a2f2351061b76759f8238627579c651e3e67866492bb2b24666fc346a38ec1334b9110bd948c230b85d8673a646bf842c0cb9fc16f453c2e6a55bee21e23dcf54025d442e36a8cdf9d266eb7308edb0a4d44953a",
  billCount: 1,
  changedAtSeq: 40,
};

/** João on 14 bills of a trip. */
export const floripaClaim = {
  ...churrascoClaim,
  guestId: "guest-joao",
  groupId: "floripa",
  sealedPreview:
    "\\x7f4228d8f11ac11614128cfd1a03e18232bc2ade6fc519da1b7290995f9417c493ae4a5d1bfe6c969b62eac55e3cb24e48d562cc31b2489896d8165a72ed871c15062b1f95117f8d838c8f01ea86fe0cdea8e96c8891a7fcd0717955c6a1d40e78bf5e3e57c600b8bfb251ee89cec0294c74003776dfab0c1185eabcd05a88fb1491d95a66051168f03a373ccad32bf877aba292af5e59aa14d8f1a8df04c378a6d07e",
  billCount: 14,
};

/** Something changed after the link was made, so its numbers are out. */
export const oldFloripaClaim = { ...floripaClaim, changedAtSeq: 41 };

export const settledClaim = {
  ...floripaClaim,
  sealedPreview:
    "\\x01022e34712480263733ff2b86554896e5059ba0e91c7979f4e7db148ebdceb4b4409d75176f66904c96d3221c539300a01a21b71b49861ec9c65e14b76dbdbcf69ce9f771c8d26f62dcd734e30925e2c91e7ebc7f174c9051b61c873cd3d71ac13a692387f1fdfd3688686cec527846e83334c14ace0ed4215617806b303fbc219ff0502d3dca9040703b42ae88da9f1a47e23a74867931433287a1987c25",
};

/** João got back all he paid, and his only bill left records it. */
export const refundedClaim = {
  ...floripaClaim,
  sealedPreview:
    "\\x1aae0a84cfed5ab082d43d5893a06523e74fb44f4334bc6ba826c83e6e86af549a38f521414050414be1a6633de185b257174e45eac94b5ff2188523d7df7bee76112b2beba821c1ec813d4c105cf6bcd58f8bc5840a67dc701be4570f471b19d84235f3aa32267cbbcd3556c1ac64b1d30bd98c7bbed09bc7cf114d3af7084191df0bb16b30e3f332fd792660f2730476fab76a0020b87cce60945493f633c92f8c7cf906df67d92296",
  billCount: 1,
};

export function visitLink(address: string): void {
  window.history.replaceState(window.history.state, "", address);
}
