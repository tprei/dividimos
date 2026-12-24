"use client";

import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { formatBRL } from "@/shared/kernel/cents";
import {
  INTRO_PEOPLE,
  splitIntroItem,
  type IntroItem,
  type IntroPerson,
  type IntroPersonId,
} from "@/account/domain/intro-demo-expense";
import { centsText } from "@/expenses/domain/item-division";
import { FoodIcon } from "./food-icon";
import { avatarRingColor, SceneAvatar } from "./scene-avatar";
import { bump, EASE_OUT } from "./scene-motion";
import { CHIP_Y0, CHIP_STEP, CHIP_H, SLOT_X, TRAY_X, TRAY_Y, TOTAL_COUNT_MS } from "./split-scene-run";

const RING_GAP = 0.36;

function describeItem(item: IntroItem, who: readonly IntroPersonId[], autoplaying: boolean): string {
  if (who.length === 0) return autoplaying ? formatBRL(item.totalCents) : "Ninguém ainda";
  if (who.length === 1) {
    const person = INTRO_PEOPLE.find((candidate) => candidate.id === who[0]);
    const name = who[0] === "voce" || person === undefined ? "você" : person.name;
    return `${formatBRL(item.totalCents)} · só ${name}`;
  }
  const parts = splitIntroItem(item, who.length);
  if (parts.every((part) => part === parts[0])) return `${formatBRL(item.totalCents)} · ${centsText(parts[0])} cada`;
  return parts.map(centsText).join(" + ");
}

function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const start = [cx + r * Math.cos(from), cy + r * Math.sin(from)];
  const end = [cx + r * Math.cos(to), cy + r * Math.sin(to)];
  const large = to - from > Math.PI ? 1 : 0;
  return `M${start[0].toFixed(2)},${start[1].toFixed(2)} A${r},${r} 0 ${large} 1 ${end[0].toFixed(2)},${end[1].toFixed(2)}`;
}

function onActivateKey(event: KeyboardEvent, activate: () => void) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  event.stopPropagation();
  activate();
}

export function ResetChip({ visible, onReset }: { visible: boolean; onReset: () => void }) {
  return (
    <g
      role="button"
      tabIndex={visible ? 0 : -1}
      aria-label="Voltar à divisão original"
      aria-hidden={!visible}
      data-on={visible ? "" : undefined}
      className="intro-reset cursor-pointer"
      onClick={(event: MouseEvent) => {
        event.stopPropagation();
        onReset();
      }}
      onKeyDown={(event) => onActivateKey(event, onReset)}
    >
      <rect x="278" y="-2" width="78" height="44" fill="transparent" />
      <rect className="intro-reset-bg" x="290" y="10" width="58" height="20" rx="10" fill="var(--muted)" />
      <path d="M301,16.5 a4.2,4.2 0 1 0 1.2,3" fill="none" stroke="var(--foreground)" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M299,14.6 l3.4,1.6 l-1.8,3"
        fill="none"
        stroke="var(--foreground)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="309" y="23.5" fontSize="9.5" fontWeight="800" fill="var(--foreground)">
        Resetar
      </text>
    </g>
  );
}

function ShareRing({ who }: { who: readonly IntroPersonId[] }) {
  const people = INTRO_PEOPLE.filter((person) => who.includes(person.id));
  if (people.length === 0) return null;
  if (people.length === 1) {
    return <circle cx="27" cy="26" r="19.5" fill="none" strokeWidth="3.4" stroke={avatarRingColor(people[0])} />;
  }
  const span = (Math.PI * 2) / people.length;
  return (
    <g fill="none" strokeWidth="3.4" strokeLinecap="round">
      {people.map((person, index) => {
        const start = -Math.PI / 2 + index * span + RING_GAP / 2;
        return <path key={person.id} d={arcPath(27, 26, 19.5, start, start + span - RING_GAP)} stroke={avatarRingColor(person)} />;
      })}
    </g>
  );
}

interface ItemChipProps {
  item: IntroItem;
  index: number;
  who: readonly IntroPersonId[];
  autoplaying: boolean;
  onCycle: () => void;
  onToggle: (person: IntroPerson) => void;
}

export function ItemChip({ item, index, who, autoplaying, onCycle, onToggle }: ItemChipProps) {
  const flagged = who.length === 0 && !autoplaying;
  const shortName = item.name.replace(/ \(.*\)/, "");
  return (
    <g transform={`translate(12 ${CHIP_Y0 + index * CHIP_STEP})`}>
      <g data-part={`chip-${item.id}`} className="intro-fx cursor-pointer" onClick={onCycle}>
        <rect y="3.5" width="336" height={CHIP_H} rx="17" fill="var(--obj-shadow)" />
        <rect width="336" height={CHIP_H} rx="17" fill="var(--obj-card)" />
        <rect
          x=".5"
          y=".5"
          width="335"
          height={CHIP_H - 1}
          rx="16.5"
          fill="none"
          stroke={flagged ? "var(--primary)" : "var(--obj-border)"}
        />
        <circle cx="27" cy="26" r="16" fill="var(--obj-muted)" />
        <ShareRing who={who} />
        <FoodIcon item={item.id} transform="translate(27 27) scale(.82)" />
        <text x="54" y="23" fontSize="12.5" fontWeight="800" fill="var(--obj-ink)">
          {item.name}
        </text>
        <text
          x="54"
          y="39"
          fontSize="9.6"
          fontWeight="700"
          fill={flagged ? "var(--obj-primary-ink)" : "var(--obj-ink-soft)"}
        >
          {describeItem(item, who, autoplaying)}
        </text>
        {INTRO_PEOPLE.map((person, slot) => (
          <ShareSlot
            key={person.id}
            item={item}
            person={person}
            cx={SLOT_X[slot]}
            on={who.includes(person.id)}
            label={`${person.name} dividiu ${shortName}`}
            onToggle={() => onToggle(person)}
          />
        ))}
      </g>
    </g>
  );
}

interface ShareSlotProps {
  item: IntroItem;
  person: IntroPerson;
  cx: number;
  on: boolean;
  label: string;
  onToggle: () => void;
}

function ShareSlot({ item, person, cx, on, label, onToggle }: ShareSlotProps) {
  return (
    <g
      role="button"
      tabIndex={0}
      aria-pressed={on}
      aria-label={label}
      className="intro-slot cursor-pointer"
      onClick={(event: MouseEvent) => {
        event.stopPropagation();
        onToggle();
      }}
      onKeyDown={(event) => onActivateKey(event, onToggle)}
    >
      <rect x={cx - 25} y="0" width="50" height={CHIP_H} fill="transparent" />
      <g data-part={`slot-${item.id}-${person.id}`} className="intro-fx">
        {on ? (
          <SceneAvatar person={person} cx={cx} cy={26} r={13} />
        ) : (
          <g>
            <circle
              cx={cx}
              cy="26"
              r="13"
              fill="none"
              stroke="var(--obj-ink-soft)"
              strokeOpacity=".45"
              strokeWidth="1.4"
              strokeDasharray="3 3"
            />
            <text
              x={cx}
              y="29.2"
              textAnchor="middle"
              fontSize="8.5"
              fontWeight="800"
              fill="var(--obj-ink-soft)"
              opacity=".75"
            >
              {person.initials}
            </text>
          </g>
        )}
      </g>
      <circle className="intro-slot-ring" cx={cx} cy="26" r="18" fill="none" stroke="var(--ring)" strokeWidth="3" />
    </g>
  );
}

interface TrayCardProps {
  person: IntroPerson;
  index: number;
  subtotalCents: number;
  totalCents: number;
  showTotal: boolean;
  countUp: boolean;
}

export function TrayCard({ person, index, subtotalCents, totalCents, showTotal, countUp }: TrayCardProps) {
  return (
    <g transform={`translate(${TRAY_X[index]} ${TRAY_Y})`}>
      <rect y="5" width="106" height="106" rx="20" fill="var(--obj-shadow)" />
      <rect width="106" height="106" rx="20" fill="var(--obj-card)" />
      <rect x=".5" y=".5" width="105" height="105" rx="19.5" fill="none" stroke="var(--obj-border)" />
      <g data-part={`tray-avatar-${person.id}`} className="intro-fx">
        <SceneAvatar person={person} cx={53} cy={27} r={17} />
      </g>
      <text x="53" y="60" textAnchor="middle" fontSize="11.5" fontWeight="800" fill="var(--obj-ink)">
        {person.name}
      </text>
      <TrayTotal cents={subtotalCents} countUp={countUp} />
      <text
        x="53"
        y="96"
        textAnchor="middle"
        fontSize="8.6"
        fontWeight="700"
        fill="var(--obj-ink-soft)"
        opacity={showTotal ? 1 : 0}
      >
        {`c/ 10%: ${formatBRL(totalCents)}`}
      </text>
    </g>
  );
}

function TrayTotal({ cents, countUp }: { cents: number; countUp: boolean }) {
  const shown = useMotionValue(cents);
  const text = useTransform(shown, (value) => formatBRL(Math.round(value)));
  const wrapRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!countUp || wrap === null || shown.get() === cents) {
      shown.set(cents);
      return;
    }
    const pulse = bump(wrap);
    const count = animate(shown, cents, { duration: TOTAL_COUNT_MS / 1000, ease: EASE_OUT });
    return () => {
      pulse.complete();
      count.stop();
    };
  }, [cents, countUp, shown]);

  return (
    <g ref={wrapRef} className="intro-fx">
      <motion.text
        x="53"
        y="80"
        textAnchor="middle"
        fontSize="14.5"
        fontWeight="700"
        fill="var(--obj-ink)"
        className="font-mono tabular-nums"
      >
        {text}
      </motion.text>
    </g>
  );
}
