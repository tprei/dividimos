"use client";

import { useState, useSyncExternalStore, type AnimationEvent } from "react";
import {
  INTRO_DEFAULT_SHARERS,
  INTRO_ITEMS,
  INTRO_PEOPLE,
  INTRO_TOTAL_CENTS,
  splitIntroBill,
  type IntroItemId,
  type IntroPersonId,
  type IntroSharers,
} from "@/account/domain/intro-demo-expense";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { PersonCap, Prop } from "./prop";
import { PixTicket } from "./pix-ticket";
import { PrintedBill } from "./printed-bill";
import { StoryDish } from "./story-dish";
import { StoryPhone } from "./story-phone";
import { StorySeat } from "./story-seat";
import { PAYER, YOU, toggled } from "./split-state";
import type { StoryStep } from "./story-step";
import { firstTableRun, nextTableRun } from "./table-run";
import styles from "./table-story.module.css";

const subscribeNever = () => () => {};
const DEFAULT_SPLIT = splitIntroBill(INTRO_DEFAULT_SHARERS);
const CONFETTI = Array.from({ length: 10 }, (_, piece) => piece);

interface TableStoryProps {
  step: StoryStep;
  /** False while the table is only on its way in or out. */
  active: boolean;
  held: boolean;
  sharers: IntroSharers;
  onShare: (sharers: IntroSharers) => void;
  onSettle: () => void;
  /** Someone started playing with the table, so the story waits for them. */
  onTakeOver: () => void;
  /** The step starts over, so it has not finished yet. */
  onReplay: () => void;
}

/** One table for the whole story: things stay where they are and each step only moves what it needs. */
export function TableStory({
  step,
  active,
  held,
  sharers,
  onShare,
  onSettle,
  onTakeOver,
  onReplay,
}: TableStoryProps) {
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false);
  const [run, setRun] = useState(() => firstTableRun(step));
  const [who, setWho] = useState<IntroPersonId>("voce");
  const next = nextTableRun(run, step, hydrated && active);
  if (next !== run) setRun(next);

  const picking = step === "pick";
  const split = splitIntroBill(sharers);
  const everyoneOwes = INTRO_PEOPLE.every((person) => person === PAYER || split.totalCents[person.id] > 0);
  const charged = split.unassignedCents === 0 && everyoneOwes ? split : DEFAULT_SPLIT;
  const shown = picking ? split : charged;
  const assigned = INTRO_PEOPLE.reduce((sum, person) => sum + shown.totalCents[person.id], 0);
  const yours = formatBRL(charged.totalCents[YOU.id]);

  const takeOver = () => {
    haptics.tap();
    onTakeOver();
    setRun({ ...run, phase: "done" });
  };

  const replay = () => {
    haptics.tap();
    onReplay();
    setRun({ ...run, phase: "run", cuts: run.cuts + 1 });
  };

  const onAnimationEnd = (event: AnimationEvent<HTMLElement>) => {
    if (run.phase !== "run" || !(event.target instanceof HTMLElement)) return;
    if (event.target.dataset.ends === step) onSettle();
  };

  const tapDish = (item: IntroItemId) => {
    onShare(toggled(sharers, item, who));
    takeOver();
  };

  const tapSeat = (person: IntroPersonId) => {
    setWho(person);
    takeOver();
  };

  const sumText = () => {
    if (!picking) return "Tudo certo, no centavo";
    if (split.unassignedCents > 0) return `Falta dividir ${formatBRL(INTRO_TOTAL_CENTS - assigned)} com o serviço`;
    return `Somou ${formatBRL(assigned)}, igual à notinha`;
  };

  return (
    <div className={styles.stage} onClick={picking ? undefined : replay} onAnimationEnd={onAnimationEnd}>
      <div
        key={run.cuts}
        data-step={step}
        data-phase={run.phase}
        data-held={held ? "" : undefined}
        data-cut={run.cuts > 0 ? "" : undefined}
        inert={!picking}
        role="group"
        aria-label="Quem consumiu cada item"
        className={styles.board}
      >
        <Prop name="mesa" />
        <Prop name="molhos" className={styles.side} />
        <Prop name="guardanapo" className={styles.side} />
        <div className={styles.top}>
          <div data-ends="eat" className={styles.bill}>
            <PrintedBill />
          </div>
          <div className={styles.slot}>
            <div className={styles.ticket}>
              <PixTicket payer={PAYER.name} amount={yours} />
            </div>
          </div>
          {INTRO_PEOPLE.map((person) => (
            <StorySeat
              key={person.id}
              person={person}
              step={step}
              cents={shown.totalCents[person.id]}
              receivesCents={charged.totalCents.voce + charged.totalCents.leo}
              chosen={picking && who === person.id}
              onTap={() => tapSeat(person.id)}
            />
          ))}
        </div>
        {INTRO_ITEMS.map((item) => (
          <StoryDish
            key={item.id}
            item={item}
            sharers={sharers[item.id]}
            picking={picking}
            chosen={sharers[item.id].includes(who)}
            onTap={() => tapDish(item.id)}
          />
        ))}
        {INTRO_PEOPLE.map((person) => (
          <span key={person.id} data-seat={person.id} className={styles.seatCap}>
            <PersonCap person={person} />
          </span>
        ))}
        <strong role="status" data-ends={step} className={styles.sum}>
          {sumText()}
        </strong>
        <StoryPhone paying={step === "settle"} payer={PAYER.name} amount={yours} />
        {CONFETTI.map((piece) => (
          <span key={piece} className={styles.bit} />
        ))}
      </div>
    </div>
  );
}
