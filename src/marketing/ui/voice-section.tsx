import { cn } from "@/shared/ui/cn";
import { SpokenBillDemo } from "./demos";
import phones from "./phone-section.module.css";
import { Prop } from "./prop";
import { Pop, Sign, Stretch } from "./stretch";
import styles from "./voice-section.module.css";

export function VoiceSection() {
  return (
    <Stretch ground="plain" className={cn(phones.beside, phones.mirrored, styles.voice)}>
      <Prop name="lata" className={styles.lata} />
      <div className={phones.words}>
        <Sign>
          Preguiça de digitar? <Pop tone="destructive">Fala.</Pop>
        </Sign>
        <div className={styles.speaker}>
          <Prop name="tucano" className={styles.tucano} />
          <p className={styles.said}>“mercado 86 reais, divide com a Carla”</p>
        </div>
      </div>
      <div className={phones.phone}>
        <Prop name="litrao" className={styles.litrao} />
        <Prop name="copo" className={styles.copo} />
        <Prop name="fritas" className={styles.fritas} />
        <SpokenBillDemo />
      </div>
    </Stretch>
  );
}
