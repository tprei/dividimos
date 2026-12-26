import { cn } from "@/shared/ui/cn";
import { InviteDemo } from "./demos";
import styles from "./invite-section.module.css";
import phones from "./phone-section.module.css";
import { Prop } from "./prop";
import { Pop, Sign, Stretch } from "./stretch";

export function InviteSection() {
  return (
    <Stretch ground="sea" className={cn(phones.beside, phones.mirrored, styles.invite)}>
      <Prop name="estrela" className={styles.estrela} />
      <Prop name="orelhao" className={styles.orelhao} />
      <div className={phones.words}>
        <Sign>
          Chama até quem <Pop tone="info">não baixou.</Pop>
        </Sign>
        <p className={phones.lede}>Manda o link no grupo. A pessoa abre no navegador, põe o nome e marca o dela.</p>
      </div>
      <div className={phones.phone}>
        <InviteDemo />
      </div>
    </Stretch>
  );
}
