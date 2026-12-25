"use client";

import { useMemo, useState } from "react";
import { VISITOR, visitorRoom } from "@/marketing/domain/sample-bill";
import { haptics } from "@/shared/device/haptics";
import { ChatScreen } from "./chat-screen";
import { DemoPhone } from "./demo-phone";
import type { DemoStep } from "./demo-play";
import { JoinScreen } from "./join-screen";
import { RoomFlow } from "./room-flow";
import { useFocusOnArrival } from "./use-focus-on-arrival";

const STEPS: readonly DemoStep[] = [
  { cue: "chat" },
  { wait: 2600 },
  { tap: "link" },
  { wait: 900 },
  { tap: "nome" },
  { type: VISITOR.firstName, into: "nome" },
  { wait: 350 },
  { tap: "entrar" },
  { wait: 1700 },
  { tap: "caipirinha-2" },
  { wait: 4200 },
];

function InviteFlow({ playing, arriving }: { playing: boolean; arriving: boolean }) {
  const [opened, setOpened] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const titleRef = useFocusOnArrival(opened, playing);
  const room = useMemo(() => visitorRoom(name ?? VISITOR.name), [name]);

  if (name !== null) return <RoomFlow start={room} playing={playing} arriving guest />;
  if (opened) {
    return (
      <JoinScreen
        titleRef={titleRef}
        onJoin={(typed) => {
          if (!playing) haptics.tap();
          setName(typed);
        }}
      />
    );
  }
  return <ChatScreen arriving={arriving} onOpen={() => setOpened(true)} />;
}

export function InviteDemo() {
  return (
    <DemoPhone label="O convite no celular de quem não tem o app" clock="21:49" steps={STEPS}>
      {({ playing, cue }) => <InviteFlow key={cue} playing={playing} arriving={playing && cue === "chat"} />}
    </DemoPhone>
  );
}
