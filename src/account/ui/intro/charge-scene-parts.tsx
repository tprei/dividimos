"use client";

import { animate, motion, useTransform, type MotionValue } from "framer-motion";
import { useEffect, useRef } from "react";
import { formatBRL } from "@/shared/kernel/cents";
import { SceneAvatar } from "./scene-avatar";
import { EASE_SPRING } from "./scene-motion";
import { OWED_CENTS, type Debt, type DebtState } from "./charge-scene-run";

const QR_PATTERN = [
  "111111101010101111111",
  "100000100101101000001",
  "101110101010001011101",
  "101110100111001011101",
  "101110101001101011101",
  "100000100100101000001",
  "111111101010101111111",
  "000000001101000000000",
  "101011110010111011010",
  "010100011011001100101",
  "101101100100101010110",
  "010010010110010101001",
  "110101101001101101101",
  "000000001010100010010",
  "111111100101011011101",
  "100000101010101100100",
  "101110100011010010111",
  "101110101100101001010",
  "101110101011011101001",
  "100000100101000110110",
  "111111101001111010101",
];

const QR_CELL = 84 / 21;
const QR_CELLS = QR_PATTERN.flatMap((row, r) =>
  [...row].flatMap((bit, c) => (bit === "1" ? [{ x: 48 + c * QR_CELL, y: 262 + r * QR_CELL }] : [])),
);

const CARD_Y = [84, 160];
const NOTIF_Y = [246, 304];

export function Meter({ remaining }: { remaining: MotionValue<number> }) {
  const text = useTransform(remaining, (cents) => formatBRL(Math.round(cents)));
  const done = useTransform(remaining, (cents) => Math.round(cents) === 0);
  const textFill = useTransform(done, (isDone) => (isDone ? "var(--success-text)" : "var(--foreground)"));
  const barFill = useTransform(done, (isDone) => (isDone ? "var(--success)" : "var(--pix)"));
  const barWidth = useTransform(remaining, (cents) => (200 * (OWED_CENTS - Math.round(cents))) / OWED_CENTS);
  return (
    <g>
      <text x="180" y="18" textAnchor="middle" fontSize="8.5" fontWeight="900" letterSpacing="2" fill="var(--muted-foreground)">
        FALTA RECEBER
      </text>
      <g data-part="meter" className="intro-fx">
        <motion.text
          x="180"
          y="50"
          textAnchor="middle"
          fontSize="27"
          fontWeight="700"
          className="font-mono tabular-nums"
          style={{ fill: textFill }}
        >
          {text}
        </motion.text>
      </g>
      <rect x="80" y="60" width="200" height="7" rx="3.5" fill="var(--muted)" />
      <rect x="80" y="60" width="200" height="7" rx="3.5" fill="none" stroke="var(--border)" />
      <motion.rect x="80" y="60" height="7" rx="3.5" width={barWidth} style={{ fill: barFill }} />
    </g>
  );
}

interface DebtCardProps {
  debt: Debt;
  index: number;
  state: DebtState;
  onCharge: (debt: number) => void;
}

function debtNote(state: DebtState): string {
  if (state === "paid") return "Pagou via Pix";
  if (state === "sent") return "Pix enviado…";
  return "Te deve";
}

export function DebtCard({ debt, index, state, onCharge }: DebtCardProps) {
  const paid = state === "paid";
  const idle = state === "idle";
  return (
    <g transform={`translate(12 ${CARD_Y[index]})`}>
      <g data-part={`card-${index}`} className="intro-fx">
        <rect y="4" width="336" height="66" rx="20" fill="var(--obj-shadow)" />
        <rect width="336" height="66" rx="20" fill="var(--obj-card)" />
        <rect
          x=".5"
          y=".5"
          width="335"
          height="65"
          rx="19.5"
          fill={paid ? "color-mix(in oklab, var(--success) 8%, var(--obj-card))" : "var(--obj-card)"}
          stroke={paid ? "color-mix(in oklab, var(--success) 55%, transparent)" : "var(--obj-border)"}
        />
        <SceneAvatar person={debt.person} cx={34} cy={33} r={19} />
        <text x="62" y="30" fontSize="13.5" fontWeight="800" fill="var(--obj-ink)">
          {debt.person.name}
        </text>
        <text x="62" y="46" fontSize="10" fontWeight="700" fill={paid ? "var(--obj-success-ink)" : "var(--obj-ink-soft)"}>
          {debtNote(state)}
        </text>
        <text
          x="236"
          y="38.5"
          textAnchor="end"
          fontSize="15"
          fontWeight="700"
          fill={paid ? "var(--obj-success-ink)" : "var(--obj-ink)"}
          className="font-mono tabular-nums"
        >
          {formatBRL(debt.cents)}
        </text>
        <g display={paid ? "none" : "inline"} className={idle ? "cursor-pointer" : undefined} onClick={() => onCharge(index)}>
          <rect x="240" y="0" width="96" height="66" fill="transparent" />
          <g data-part={`pill-${index}`} className="intro-fx">
            <rect x="250" y="16" width="76" height="34" rx="17" fill={idle ? "var(--cta)" : "var(--obj-muted)"} />
            <text
              x="288"
              y="37.5"
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="800"
              fill={idle ? "var(--cta-foreground)" : "var(--obj-ink-soft)"}
            >
              {idle ? "Cobrar" : "Cobrado"}
            </text>
          </g>
        </g>
        <g display={paid ? "inline" : "none"}>
          <g data-part={`paid-${index}`} className="intro-fx">
            <circle cx="300" cy="33" r="15" fill="var(--success)" />
            <path
              d="M293.6,33 l4.4,4.6 l8,-9.2"
              fill="none"
              stroke="var(--on-art-white)"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>
      </g>
    </g>
  );
}

export function QrCard({ label }: { label: string }) {
  return (
    <g>
      <rect x="14" y="249" width="152" height="172" rx="20" fill="var(--obj-shadow)" />
      <rect x="14" y="244" width="152" height="172" rx="20" fill="var(--paper)" />
      <rect x="14.5" y="244.5" width="151" height="171" rx="19.5" fill="none" stroke="var(--qr-card-edge)" />
      <g data-part="qr" className="intro-fx">
        <rect x="44" y="258" width="92" height="92" rx="10" fill="var(--qr-plate)" />
        <g fill="var(--pix-deep)">
          {QR_CELLS.map((cell) => (
            <rect key={`${cell.x}-${cell.y}`} x={cell.x} y={cell.y} width={QR_CELL} height={QR_CELL} rx=".6" />
          ))}
        </g>
        <rect x="79" y="293" width="22" height="22" rx="6" fill="var(--paper)" />
        <rect x="84" y="298" width="12" height="12" rx="2.5" transform="rotate(45 90 304)" fill="var(--pix)" />
      </g>
      <text x="90" y="372" textAnchor="middle" fontSize="10.5" fontWeight="900" fill="var(--ink)">
        Pix copia e cola
      </text>
      <text x="90" y="392" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--ink-soft)" className="tabular-nums">
        {label}
      </text>
    </g>
  );
}

export function Coins() {
  return (
    <g>
      <ellipse cx="292" cy="412" rx="36" ry="4" fill="var(--obj-shadow)" />
      <ellipse cx="276" cy="402" rx="19" ry="7" fill="var(--coin-ink)" />
      <ellipse cx="276" cy="398" rx="19" ry="7" fill="var(--food-gold)" />
      <ellipse cx="276" cy="394" rx="19" ry="7" fill="var(--coin-ink)" />
      <ellipse cx="276" cy="390" rx="19" ry="7" fill="var(--food-gold)" />
      <ellipse cx="276" cy="390" rx="12" ry="4" fill="none" stroke="var(--coin-ink)" strokeOpacity=".45" strokeWidth="1.2" />
      <ellipse cx="312" cy="404" rx="17" ry="6" fill="var(--coin-ink)" />
      <ellipse cx="312" cy="400" rx="17" ry="6" fill="var(--food-gold)" />
      <ellipse cx="312" cy="400" rx="10.5" ry="3.4" fill="none" stroke="var(--coin-ink)" strokeOpacity=".45" strokeWidth="1.2" />
      <g transform="rotate(-18 322 370)">
        <rect x="310" y="356" width="24" height="26" rx="12" fill="var(--food-gold)" stroke="var(--coin-ink)" strokeWidth="1.6" />
        <text x="322" y="373" textAnchor="middle" fontSize="10" fontWeight="900" fill="var(--coin-ink)">
          R$
        </text>
      </g>
    </g>
  );
}

export function Notification({ debt, slot, drop }: { debt: Debt; slot: number; drop: boolean }) {
  const bodyRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (!drop || body === null) return;
    const controls = animate(
      body,
      { y: [-70, 0], opacity: [0, 1, 1] },
      { duration: 0.55, ease: EASE_SPRING, opacity: { times: [0, 0.55, 1] } },
    );
    return () => controls.complete();
  }, [drop]);

  return (
    <g transform={`translate(176 ${NOTIF_Y[slot]})`}>
      <g ref={bodyRef} className="intro-fx">
        <rect y="4" width="172" height="48" rx="16" fill="var(--obj-shadow)" />
        <rect width="172" height="48" rx="16" fill="var(--obj-card)" />
        <rect x=".5" y=".5" width="171" height="47" rx="15.5" fill="none" stroke="var(--obj-border)" />
        <circle cx="23" cy="24" r="13" fill="var(--pix)" />
        <rect
          x="17.5"
          y="18.5"
          width="11"
          height="11"
          rx="2.6"
          transform="rotate(45 23 24)"
          fill="none"
          stroke="var(--on-art-white)"
          strokeWidth="2"
        />
        <text x="43" y="21" fontSize="10" fontWeight="800" fill="var(--obj-ink)">
          {`${debt.person.name} te pagou `}
          <tspan fontWeight="700" className="font-mono">
            {formatBRL(debt.cents)}
          </tspan>
        </text>
        <text x="43" y="36" fontSize="9.2" fontWeight="700" fill="var(--obj-ink-soft)">
          via Pix · agora
        </text>
      </g>
    </g>
  );
}
