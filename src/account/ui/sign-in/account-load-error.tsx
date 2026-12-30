import { BrandMark } from "@/shared/ui/brand-mark";
import { buttonVariants } from "@/shared/ui/button-variants";
import { CenteredScreen } from "@/shared/ui/centered-screen";
import { StateMessage } from "@/shared/ui/state-message";

/** The account could not be read on the way in. Loading the same page again is the retry. */
export function AccountLoadError({ retryUrl }: { retryUrl: string }) {
  return (
    <CenteredScreen>
      <StateMessage
        art={<BrandMark from="logo" state="offline" className="size-14" />}
        title="Não conseguimos carregar sua conta"
        message="Pode ser a conexão."
        level={1}
      >
        <a className={buttonVariants()} href={retryUrl}>
          Tentar de novo
        </a>
      </StateMessage>
    </CenteredScreen>
  );
}
