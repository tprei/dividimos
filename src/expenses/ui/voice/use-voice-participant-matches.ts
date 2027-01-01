"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import type { VoiceCandidate } from "@/expenses/application/voice-people";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { VOICE_SELF_HANDLE } from "@/expenses/domain/spoken-self";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { Person } from "@/people/domain/person";
import { isCalled, isFirstPersonMention, matchSpokenName } from "@/people/domain/spoken-name";

function participantOf({ id, name, handle, avatarUrl, guestLabel }: VoiceCandidate): ResolvedParticipant {
  if (guestLabel !== undefined) return { type: "guest", name, guestId: id };
  return { type: "member", userId: id, handle, name, avatarUrl };
}

/** The parser only knows the members, so it cannot settle a name that a guest has too. Saying the @ does. */
function mayBeGuest(spokenName: string, people: readonly VoiceCandidate[]): boolean {
  if (spokenName.trim().startsWith("@")) return false;
  return people.some((person) => person.guestLabel !== undefined && isCalled(spokenName, person));
}

interface VoiceParticipantMatchesOptions {
  result: SpokenExpense;
  me: Person;
  people: VoiceCandidate[];
  markDirty: () => void;
}

export interface VoiceParticipantMatches {
  candidates: VoiceCandidate[];
  resolved: (ResolvedParticipant | null)[];
  expandedIdx: number | null;
  setExpandedIdx: Dispatch<SetStateAction<number | null>>;
  matchToPerson: (idx: number, person: VoiceCandidate) => void;
  matchAsGuest: (idx: number) => void;
  clearMatch: (idx: number) => void;
}

export function useVoiceParticipantMatches({
  result,
  me,
  people,
  markDirty,
}: VoiceParticipantMatchesOptions): VoiceParticipantMatches {
  const candidates = people.filter((candidate) => candidate.id !== me.id);
  const [resolved, setResolved] = useState<(ResolvedParticipant | null)[]>(() =>
    result.participants.map((participant) => {
      if (participant.matchedHandle === VOICE_SELF_HANDLE || isFirstPersonMention(participant.spokenName)) {
        return participantOf(me);
      }
      if (participant.matchedHandle && participant.confidence === "high") {
        const member = people.find((candidate) => candidate.handle === participant.matchedHandle);
        if (member) {
          return mayBeGuest(participant.spokenName, people) ? null : participantOf(member);
        }
      }
      const matched = matchSpokenName(participant.spokenName, candidates).match;
      if (matched) {
        return participantOf(matched);
      }
      return null;
    }),
  );
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  const matchToPerson = (idx: number, person: VoiceCandidate) => {
    markDirty();
    setResolved((previous) => {
      const next = [...previous];
      next[idx] = participantOf(person);
      return next;
    });
    setExpandedIdx(null);
  };

  const matchAsGuest = (idx: number) => {
    markDirty();
    setResolved((previous) => {
      const next = [...previous];
      next[idx] = { type: "guest", name: result.participants[idx].spokenName };
      return next;
    });
    setExpandedIdx(null);
  };

  const clearMatch = (idx: number) => {
    markDirty();
    setResolved((previous) => {
      const next = [...previous];
      next[idx] = null;
      return next;
    });
  };

  return { candidates, resolved, expandedIdx, setExpandedIdx, matchToPerson, matchAsGuest, clearMatch };
}
