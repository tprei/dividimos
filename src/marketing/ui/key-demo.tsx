"use client";

import { useState, type CSSProperties } from "react";
import { Server } from "lucide-react";
import { LOCKED_BILLS, RING_PEOPLE, RING_VIEWER, type LockedBill } from "@/marketing/domain/key-ring";
import type { SamplePerson } from "@/marketing/domain/sample-people";
import { avatarStyle, UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";
import type { DemoStep } from "./demo-play";
import { Finger, ReplayButton } from "./demo-stage";
import styles from "./key-demo.module.css";
import { Prop } from "./prop";
import { useDemo } from "./use-demo";

const KEY_CUTS = [
  "V146l-8 11-8-11v-6l8-5-8-6v-6l8-5-8-6V65.7",
  "V146l-8 11-8-11v-12l7-4-7-4v-8l10-6-10-6V65.7",
  "V146l-8 11-8-11v-4l9-6-9-6v-10l6-4-6-4V65.7",
];

const STEPS: readonly DemoStep[] = [{ wait: 1800 }, { tap: "Diego" }, { wait: 6500 }];

interface RingState {
  gone: readonly string[];
  changes: number;
  last: string | null;
}

function Faces({ people }: { people: readonly SamplePerson[] }) {
  return (
    <div className={styles.faces}>
      {people.map(({ id, name }) => (
        <UserAvatar key={id} id={id} name={name} size="sm" />
      ))}
    </div>
  );
}

function names(people: readonly SamplePerson[]): string {
  return new Intl.ListFormat("pt-BR").format(
    people.map(({ id, firstName }) => (id === RING_VIEWER.id ? "você" : firstName)),
  );
}

interface PapersProps {
  bill: LockedBill;
  inside: readonly SamplePerson[];
  outside: readonly SamplePerson[];
}

function Papers({ bill, inside, outside }: PapersProps) {
  return (
    <div className={styles.papers}>
      <div className={styles.paper}>
        <div className={styles.reader}>
          <Faces people={inside} />
          <span className="sr-only">Quem lê: {names(inside)}</span>
        </div>
        <p className={styles.line}>{bill.title}</p>
        <p className={styles.sum}>{formatBRL(bill.cents)}</p>
      </div>
      <div className={cn(styles.paper, styles.locked)}>
        <div className={styles.reader}>
          <Server aria-hidden="true" />
          <span>servidor</span>
          <Faces people={outside} />
          {outside.length > 0 && <span className="sr-only">e {names(outside)}</span>}
        </div>
        <p aria-hidden="true" className={styles.line}>
          {bill.scrambled[0]}
        </p>
        <p aria-hidden="true" className={styles.sum}>
          {bill.scrambled[1]}
        </p>
        <p className="sr-only">Só letra embaralhada</p>
        <Prop name="cadeado" className={styles.cadeado} />
      </div>
    </div>
  );
}

function Ring({ playing }: { playing: boolean }) {
  const [{ gone, changes, last }, setRing] = useState<RingState>({ gone: [], changes: 0, last: null });
  const inside = RING_PEOPLE.filter(({ id }) => !gone.includes(id));
  const outside = RING_PEOPLE.filter(({ id }) => gone.includes(id));

  const toggle = ({ id, firstName }: SamplePerson) => {
    if (!playing) haptics.impact();
    const back = gone.includes(id);
    setRing({
      gone: back ? gone.filter((other) => other !== id) : [...gone, id],
      changes: back ? changes : changes + 1,
      last: back
        ? `${firstName} voltou e ganhou a chave.`
        : `${firstName} saiu e a chave trocou. A próxima conta só abre pra quem ficou.`,
    });
  };

  return (
    <>
      <div className={styles.ring}>
        {RING_PEOPLE.map((person, index) => {
          const out = gone.includes(person.id);
          return (
            <button
              key={person.id}
              type="button"
              data-tap={person.firstName}
              aria-pressed={!out}
              aria-label={`Chave de ${person.id === RING_VIEWER.id ? "você" : person.firstName}`}
              disabled={person.id === RING_VIEWER.id}
              onClick={() => toggle(person)}
              style={{ "--seat": index, "--tone": avatarStyle(person.id).backgroundColor } as CSSProperties}
              className={cn(styles.key, out && styles.out)}
            >
              <svg key={changes} viewBox="0 0 60 160" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d={`M30 1a9 9 0 0 1 5 16.5A25 25 0 0 1 38 65.7${KEY_CUTS[changes % KEY_CUTS.length]}A25 25 0 0 1 25 17.5 9 9 0 0 1 30 1zM30 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8z`}
                />
              </svg>
              <UserAvatar id={person.id} name={person.name} size="sm" />
            </button>
          );
        })}
      </div>
      <p className={styles.told}>{last ?? "Toca em quem saiu do grupo."}</p>
      <p role="status" className="sr-only">
        {!playing && last}
      </p>
      <Papers
        key={`${changes}-${gone.length}`}
        bill={LOCKED_BILLS[changes % LOCKED_BILLS.length]}
        inside={inside}
        outside={outside}
      />
    </>
  );
}

export function KeyDemo() {
  const { stageRef, fingerRef, run, state, yours, takeOver, takeOverInside, replay } = useDemo(STEPS);
  return (
    <div className={styles.demo}>
      <div
        ref={stageRef}
        role="group"
        aria-label="A chave do grupo"
        tabIndex={-1}
        className={styles.stage}
        onClickCapture={takeOver}
        onKeyDownCapture={takeOverInside}
        onFocusCapture={takeOverInside}
      >
        <Ring key={run} playing={state.playing} />
        <Finger ref={fingerRef} />
      </div>
      <ReplayButton shown={yours} onReplay={replay} className={styles.again} />
    </div>
  );
}
