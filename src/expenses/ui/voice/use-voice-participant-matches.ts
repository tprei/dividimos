"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { VOICE_SELF_HANDLE } from "@/expenses/domain/spoken-self";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { Person } from "@/people/domain/person";
import { isFirstPersonMention, matchSpokenName } from "@/people/domain/spoken-name";

function memberOf(profile: Person): ResolvedParticipant {
  return {
    type: "member",
    userId: profile.id,
    handle: profile.handle,
    name: profile.name,
    avatarUrl: profile.avatarUrl,
  };
}

interface VoiceParticipantMatchesOptions {
  result: SpokenExpense;
  me: Person;
  people: Person[];
  markDirty: () => void;
}

export interface VoiceParticipantMatches {
  candidates: Person[];
  resolved: (ResolvedParticipant | null)[];
  expandedIdx: number | null;
  setExpandedIdx: Dispatch<SetStateAction<number | null>>;
  matchToMember: (idx: number, member: Person) => void;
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
        return memberOf(me);
      }
      if (participant.matchedHandle && participant.confidence === "high") {
        const member = people.find((candidate) => candidate.handle === participant.matchedHandle);
        if (member) {
          return memberOf(member);
        }
      }
      const matched = matchSpokenName(participant.spokenName, candidates).match;
      if (matched) {
        return memberOf(matched);
      }
      return null;
    }),
  );
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  const matchToMember = (idx: number, member: Person) => {
    markDirty();
    setResolved((previous) => {
      const next = [...previous];
      next[idx] = memberOf(member);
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

  return { candidates, resolved, expandedIdx, setExpandedIdx, matchToMember, matchAsGuest, clearMatch };
}
