import { cn } from "@/shared/ui/cn";
import { GroupDemo } from "./demos";
import styles from "./group-section.module.css";
import phones from "./phone-section.module.css";
import { Prop } from "./prop";
import { Pop, Sign, Stretch } from "./stretch";

export function GroupSection() {
  return (
    <Stretch ground="sand" className={cn(phones.beside, styles.group)}>
      <Prop name="guardaSol" className={styles.guardaSol} />
      <Prop name="kombi" className={styles.kombi} />
      <div className={phones.words}>
        <Sign>
          Viagem, república, <Pop tone="primary">futebol de quinta.</Pop>
        </Sign>
        <p className={phones.lede}>O grupo guarda tudo e mostra quem paga quem, com menos Pix pra acertar.</p>
      </div>
      <div className={phones.phone}>
        <Prop name="bola" className={styles.bola} />
        <GroupDemo />
      </div>
    </Stretch>
  );
}
