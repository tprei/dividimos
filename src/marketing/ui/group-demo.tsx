"use client";

import { useState } from "react";
import type { Transfer } from "@/ledger/domain/balances";
import { GROUP_PEOPLE } from "@/marketing/domain/sample-group";
import { DemoPhone } from "./demo-phone";
import type { DemoStep } from "./demo-play";
import { GroupScreen } from "./group-screen";
import { PixSheet } from "./pix-sheet";
import { useFocusOnArrival } from "./use-focus-on-arrival";

const STEPS: readonly DemoStep[] = [
  { wait: 1500 },
  { tap: "simplificar" },
  { wait: 2300 },
  { tap: "plano" },
  { wait: 5200 },
];

function GroupFlow({ playing }: { playing: boolean }) {
  const [paying, setPaying] = useState<Transfer | null>(null);
  const groupTitle = useFocusOnArrival(paying === null, playing);
  const sheetTitle = useFocusOnArrival(paying !== null, playing);
  const payee = GROUP_PEOPLE.find(({ id }) => id === paying?.toId);

  return (
    <>
      <div inert={paying !== null} className="flex min-h-0 flex-1 flex-col">
        <GroupScreen titleRef={groupTitle} onPay={setPaying} />
      </div>
      {paying && payee && (
        <PixSheet payee={payee} cents={paying.amountCents} titleRef={sheetTitle} onClose={() => setPaying(null)} />
      )}
    </>
  );
}

export function GroupDemo() {
  return (
    <DemoPhone label="O grupo da viagem no celular da Carla" clock="22:03" steps={STEPS}>
      {({ playing }) => <GroupFlow playing={playing} />}
    </DemoPhone>
  );
}
