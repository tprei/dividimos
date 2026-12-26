import type { CSSProperties } from "react";
import {
  INTRO_PEOPLE,
  splitIntroItem,
  type IntroItem,
  type IntroItemId,
  type IntroPersonId,
} from "@/account/domain/intro-demo-expense";
import { centsText } from "@/expenses/domain/item-division";
import { PersonCap, Prop, type PropName } from "./prop";
import { capPlace } from "./split-state";
import styles from "./story-dish.module.css";

const TABLE_NAMES: Record<IntroItemId, string> = {
  chopp: "Chopp",
  batata: "Batata",
  caipirinha: "Caipirinha",
  pastel: "Pastel",
  guarana: "Guaraná",
};

const LEFTOVERS: Partial<Record<IntroItemId, PropName>> = {
  chopp: "choppFim",
  batata: "batataFim",
  pastel: "pastelFim",
};

interface StoryDishProps {
  item: IntroItem;
  sharers: readonly IntroPersonId[];
  picking: boolean;
  chosen: boolean;
  onTap: () => void;
}

function shareText(item: IntroItem, sharers: number): string {
  if (sharers === 0) return "de quem é?";
  if (sharers === 1) return centsText(item.totalCents);
  const parts = splitIntroItem(item, sharers);
  return parts.every((part) => part === parts[0]) ? `${centsText(parts[0])} cada` : parts.map(centsText).join(" + ");
}

/** What was ordered. It gets eaten in the first step and keeps its place on the table until the bill is split. */
export function StoryDish({ item, sharers, picking, chosen, onTap }: StoryDishProps) {
  const leftover = LEFTOVERS[item.id];
  const name = TABLE_NAMES[item.id];
  const share = shareText(item, sharers.length);
  const people = INTRO_PEOPLE.filter((person) => sharers.includes(person.id));
  const label = [name, share, ...people.map((person) => person.name)].join(", ");

  return (
    <>
      <span data-dish={item.id} className={styles.food}>
        {leftover && <Prop name={leftover} className={styles.leftover} />}
        <Prop name={item.id} className={leftover && styles.full} />
      </span>
      <button
        type="button"
        data-dish={item.id}
        aria-label={label}
        aria-pressed={chosen}
        onClick={onTap}
        className={styles.dish}
      >
        {picking &&
          people.map((person) => {
            const place = capPlace(item.id, person.id, sharers);
            return (
              <span
                key={person.id}
                className={styles.cap}
                style={
                  {
                    "--left": `${place.leftEm}em`,
                    "--from-x": `${place.fromX}em`,
                    "--from-y": `${place.fromY}em`,
                    "--wait": `${place.delayMs}ms`,
                  } as CSSProperties
                }
              >
                <PersonCap person={person} className={styles.hop} />
              </span>
            );
          })}
        {sharers.length === 0 && <span className={styles.nobody}>{share}</span>}
        <span className={styles.name}>{name}</span>
      </button>
    </>
  );
}
