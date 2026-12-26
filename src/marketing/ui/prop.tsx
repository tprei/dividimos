import { cn } from "@/shared/ui/cn";
import styles from "./prop.module.css";

export type PropName =
  | "bau"
  | "bola"
  | "cadeado"
  | "caipi"
  | "canga"
  | "capivara"
  | "caramelo"
  | "chinelos"
  | "coco"
  | "cofrinho"
  | "copo"
  | "estrela"
  | "fritas"
  | "guardaSol"
  | "kombi"
  | "lata"
  | "litrao"
  | "maquininha"
  | "orelhao"
  | "tampa"
  | "tucano";

interface PropProps {
  name: PropName;
  className?: string;
}

export function Prop({ name, className }: PropProps) {
  return <i aria-hidden="true" className={cn(styles.prop, styles[name], className)} />;
}
