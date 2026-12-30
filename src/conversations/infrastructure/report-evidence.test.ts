import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromBase64Url, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { chatTextCommitment, openChat, sealChat } from "@/groups/infrastructure/message-format";
import { type ChatScope } from "@/groups/domain/message";
import { sha256 } from "@/keys/infrastructure/hash";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import {
  verifyReportMessageEvidence,
  type LiveReportChatBinding,
} from "@/conversations/infrastructure/report-evidence";

const SCOPE: ChatScope = {
  groupId: "0f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f",
  clientId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  senderId: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d",
  senderGeneration: 2,
  epoch: 3,
};

const OTHER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const EXACT_TEXT = "\uFEFF \te\u0301😀\r\n ";
const INVALID_ARGUMENT = expect.objectContaining({ code: "invalid_argument" });
const INVALID_WIRE = expect.objectContaining({ code: "invalid_wire" });

async function fixture(text = EXACT_TEXT) {
  const author = await generateIdentityKeyPair();
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const signingKey = await importSigningKey(author.privatePkcs8);
  const envelope = await sealChat({ scope: SCOPE, key, signingKey, text });
  const opened = await openChat({ envelope, key, identityPublicRaw: author.publicRaw });
  return {
    targetUserId: SCOPE.senderId,
    authorPublicRaw: author.publicRaw,
    binding: {
      kind: "live",
      groupId: envelope.groupId,
      clientId: envelope.clientId,
      senderGeneration: envelope.senderGeneration,
      epoch: envelope.epoch,
      ctDigest: toPgBytea(await sha256(envelope.ct)),
      commitment: toPgBytea(envelope.commitment),
      authorSignature: toPgBytea(envelope.signature),
    } satisfies LiveReportChatBinding,
    evidence: { text: opened.text, salt: opened.salt },
  };
}

function swapByte(hex: string): string {
  return `${hex.slice(0, -1)}${hex.endsWith("0") ? "1" : "0"}`;
}

describe("verifyReportMessageEvidence", () => {
  it.each([EXACT_TEXT, " \t\r\n\u2003"])("authenticates exact opened text %j without a group key", async (text) => {
    const input = await fixture(text);
    expect(input.evidence.text).toBe(text);
    await expect(verifyReportMessageEvidence(input)).resolves.toBeUndefined();
  });

  it("rejects swaps of target, author key, and each signed binding field", async () => {
    const input = await fixture();
    const { binding } = input;
    const differentAuthor = await generateIdentityKeyPair();
    const changes: Partial<LiveReportChatBinding>[] = [
      { groupId: OTHER_ID },
      { clientId: OTHER_ID },
      { senderGeneration: 1 },
      { epoch: 4 },
      { ctDigest: swapByte(binding.ctDigest) },
      { commitment: swapByte(binding.commitment) },
      { authorSignature: swapByte(binding.authorSignature) },
    ];
    for (const change of changes) {
      await expect(verifyReportMessageEvidence({ ...input, binding: { ...binding, ...change } })).rejects.toThrow(
        INVALID_ARGUMENT,
      );
    }
    await expect(verifyReportMessageEvidence({ ...input, targetUserId: OTHER_ID })).rejects.toThrow(INVALID_ARGUMENT);
    await expect(verifyReportMessageEvidence({ ...input, authorPublicRaw: differentAuthor.publicRaw })).rejects.toThrow(
      INVALID_ARGUMENT,
    );
  });

  it("rejects a matching but unsigned substituted commitment", async () => {
    const input = await fixture();
    const text = "forged snapshot";
    const commitment = toPgBytea(await chatTextCommitment(SCOPE, fromBase64Url(input.evidence.salt), text));
    await expect(
      verifyReportMessageEvidence({
        ...input,
        binding: { ...input.binding, commitment },
        evidence: { ...input.evidence, text },
      }),
    ).rejects.toThrow(INVALID_ARGUMENT);
  });

  it("rejects substitutions of committed text or salt even with a valid signature", async () => {
    const input = await fixture();
    const saltBytes = fromBase64Url(input.evidence.salt);
    saltBytes[0] = saltBytes[0] === 0 ? 1 : 0;
    for (const evidence of [
      { ...input.evidence, text: EXACT_TEXT.trim() },
      { ...input.evidence, text: EXACT_TEXT.normalize("NFC") },
      { ...input.evidence, salt: toBase64Url(saltBytes) },
      { ...input.evidence, salt: `${input.evidence.salt}=` },
    ]) {
      await expect(verifyReportMessageEvidence({ ...input, evidence })).rejects.toThrow(INVALID_ARGUMENT);
    }
  });

  it("rejects non-live, noncanonical, or incomplete server binding claims", async () => {
    const input = await fixture();
    const { binding } = input;
    for (const bad of [
      null,
      { kind: "reported", report: {} },
      { ...binding, senderId: input.targetUserId },
      { ...binding, clientId: binding.clientId.toUpperCase() },
      { ...binding, epoch: 0 },
      { ...binding, senderGeneration: 2147483648 },
      { ...binding, senderGeneration: 1.5 },
      { ...binding, senderGeneration: "2" },
      { ...binding, ctDigest: "00".repeat(32) },
      { ...binding, ctDigest: "\\x" + "FF".repeat(32) },
      { ...binding, commitment: binding.commitment.slice(0, -2) },
      { ...binding, authorSignature: null },
    ]) {
      await expect(verifyReportMessageEvidence({ ...input, binding: bad as LiveReportChatBinding })).rejects.toThrow(
        INVALID_WIRE,
      );
    }
  });

  it("uses the submitted opening and server claims captured before awaiting crypto", async () => {
    const input = await fixture();
    const verification = verifyReportMessageEvidence(input);
    input.targetUserId = OTHER_ID;
    input.binding.groupId = OTHER_ID;
    input.binding.commitment = swapByte(input.binding.commitment);
    input.authorPublicRaw.fill(0);
    input.evidence.text = "changed while awaiting verification";
    await expect(verification).resolves.toBeUndefined();

    const bad = await fixture();
    const validText = bad.evidence.text;
    bad.evidence.text = "forged snapshot";
    const rejected = verifyReportMessageEvidence(bad);
    bad.evidence.text = validText;
    await expect(rejected).rejects.toThrow(INVALID_ARGUMENT);
  });
});
