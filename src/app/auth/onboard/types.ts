import type { PixVaultV1 } from "@/lib/e2ee/pix-vault";

export type OnboardingActionResult = { error: string } | undefined;

export type OnboardingInput = {
  handle: string;
  name: string;
  pix: PixVaultV1 | null;
};

export type OnboardingSubmit = (input: OnboardingInput) => Promise<OnboardingActionResult>;
