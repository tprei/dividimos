import Link from "next/link";
import { buttonVariants } from "@/shared/ui/button-variants";
import { CenteredScreen } from "@/shared/ui/centered-screen";
import { MessageMiniature, StateMessage } from "@/shared/ui/state-message";

export default function NotFound() {
  return (
    <CenteredScreen>
      <StateMessage art={<MessageMiniature kind="chinelo" />} title="Página não encontrada" level={1}>
        <Link href="/app" className={buttonVariants()}>
          Ir pro início
        </Link>
      </StateMessage>
    </CenteredScreen>
  );
}
