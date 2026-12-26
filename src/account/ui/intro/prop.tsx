import { cn } from "@/shared/ui/cn";
import type { IntroItemId, IntroPerson } from "@/account/domain/intro-demo-expense";
import styles from "./prop.module.css";

export type PropName =
  | IntroItemId
  | "choppFim"
  | "batataFim"
  | "pastelFim"
  | "molhos"
  | "guardanapo"
  | "mesa";

interface PropProps {
  name: PropName;
  className?: string;
}

/** One rendered object. The picture lives in CSS, so only the current theme's file downloads. */
export function Prop({ name, className }: PropProps) {
  return <span aria-hidden="true" className={cn(styles.prop, styles[name], className)} />;
}

interface PersonCapProps {
  person: IntroPerson;
  className?: string;
}

/** A demo person on the table: a bottle cap in their color with their initials. */
export function PersonCap({ person, className }: PersonCapProps) {
  return (
    <span aria-hidden="true" className={cn(styles.prop, styles.cap, styles[person.id], className)}>
      <span className={styles.initials}>{person.initials}</span>
    </span>
  );
}
