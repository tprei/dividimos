import { useState } from "react";
import { CheckCheck, Eye } from "lucide-react";
import { GROUP_DEBTS, GROUP_PEOPLE, GROUP_PIX, GROUP_VIEWER } from "@/marketing/domain/sample-group";
import type { Transfer } from "@/ledger/domain/balances";
import {
  getCurvedPath,
  getLabelPosition,
  getNodePosition,
  VIEWBOX,
} from "@/settlements/ui/balances/debt-graph-geometry";
import { GraphNode } from "@/settlements/ui/balances/debt-graph-node";
import { formatBRL } from "@/shared/kernel/cents";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import styles from "./debt-graph.module.css";

const PLACES = new Map(GROUP_PEOPLE.map(({ id }, index) => [id, getNodePosition(index, GROUP_PEOPLE.length)]));
const NAMES = new Map(GROUP_PEOPLE.map(({ id, firstName }) => [id, id === GROUP_VIEWER.id ? "Você" : firstName]));

function spoken(transfers: readonly Transfer[]): string {
  return transfers
    .map(
      ({ fromId, toId, amountCents }) => `${NAMES.get(fromId)} paga ${formatBRL(amountCents)} pra ${NAMES.get(toId)}`,
    )
    .join(", ");
}

function Arrows({ transfers }: { transfers: readonly Transfer[] }) {
  return transfers.map(({ fromId, toId, amountCents }) => {
    const from = PLACES.get(fromId);
    const to = PLACES.get(toId);
    if (!from || !to) return null;
    const label = getLabelPosition(from, to, false);
    return (
      <g key={`${fromId}-${toId}`} className={styles.arrow}>
        <path
          d={getCurvedPath(from, to)}
          markerEnd="url(#seta)"
          className="fill-none stroke-primary"
          strokeWidth={1.75}
          strokeLinecap="round"
        />
        <foreignObject x={label.x - 28} y={label.y - 10} width={56} height={20} className="overflow-visible">
          <div className="flex items-center justify-center rounded-full border border-border bg-card px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap text-primary-text tabular-nums shadow-sm">
            {formatBRL(amountCents)}
          </div>
        </foreignObject>
      </g>
    );
  });
}

export function DebtGraph() {
  const [raw, setRaw] = useState(true);
  const transfers = raw ? GROUP_DEBTS : GROUP_PIX;
  return (
    <>
      <svg
        viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}
        role="img"
        aria-label={spoken(transfers)}
        className="mx-auto w-full max-w-xs"
      >
        <defs>
          <marker id="seta" markerWidth="8" markerHeight="8" refX="4" refY="2" orient="auto">
            <path d="M 0 0 L 4 2 L 0 4 Z" className="fill-primary" />
          </marker>
        </defs>
        <g key={String(raw)}>
          <Arrows transfers={transfers} />
        </g>
        {GROUP_PEOPLE.map((person) => (
          <GraphNode
            key={person.id}
            participant={person}
            position={PLACES.get(person.id) ?? { x: 0, y: 0 }}
            label={NAMES.get(person.id)}
            accessibleLabel={person.name}
          />
        ))}
      </svg>
      <div className="flex justify-center pt-1">
        <button
          type="button"
          data-tap="plano"
          onClick={() => setRaw(!raw)}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "text-muted-foreground")}
        >
          {raw ? <CheckCheck aria-hidden="true" /> : <Eye aria-hidden="true" />}
          {raw ? "Ver plano simplificado" : "Ver dívidas originais"}
        </button>
      </div>
    </>
  );
}
