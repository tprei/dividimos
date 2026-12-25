import { OnboardVaultForm } from "@/account/ui/onboarding/onboard-form-vault";
import type { Me } from "@/people/domain/person";
import { Scenery } from "@/shared/ui/scenery/scenery";
import { marina } from "../sample/people";
import type { RenderedScreen, Screens } from "../screen";

function onboardingScreen(me: Me): RenderedScreen {
  return {
    path: "/auth/onboard",
    shell: "none",
    render: () => (
      <>
        <Scenery variant="onboard" className="-z-10" />
        <OnboardVaultForm me={me} next="/app" />
      </>
    ),
  };
}

export const screens: Screens = {
  filled: onboardingScreen({ ...marina, onboarded: false }),
  empty: onboardingScreen({ ...marina, name: "", handle: "", onboarded: false }),
};
