import { cn } from "@/shared/ui/cn";
import { RoomDemo } from "./demos";
import { LandingLink } from "./landing-link";
import phones from "./phone-section.module.css";
import { Prop } from "./prop";
import styles from "./room-section.module.css";
import { Pop, Sign, Stretch } from "./stretch";

export function RoomSection() {
  return (
    <Stretch ground="sand" joined id="como-funciona" className={phones.beside}>
      <div className={phones.words}>
        <Sign>
          Foto, marcou, <Pop tone="success">Pix.</Pop>
        </Sign>
        <p className={phones.lede}>
          Tira foto da nota. Cada um toca no que pediu. O Pix sai no valor certo, com os 10%.
        </p>
        <p className={phones.dare}>
          Você é a Carla: beliscou as <mark data-item="fries">fritas</mark>, tomou uma{" "}
          <mark data-item="caipirinha">caipirinha</mark> e um <mark data-item="soda">guaraná</mark>. Marca aí.
        </p>
        <LandingLink href="/app" size="lg" className={phones.cta}>
          Bora rachar
        </LandingLink>
      </div>
      <div className={cn(phones.phone, styles.phone)}>
        <Prop name="caramelo" className={styles.caramelo} />
        <Prop name="coco" className={styles.coco} />
        <Prop name="chinelos" className={styles.chinelos} />
        <Prop name="tampa" className={styles.tampa} />
        <RoomDemo />
      </div>
    </Stretch>
  );
}
