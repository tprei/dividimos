import { UserPlus } from "lucide-react";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { VOICE_SELF_HANDLE } from "@/expenses/domain/spoken-self";
import type { VoiceParticipantMatches } from "@/expenses/ui/voice/use-voice-participant-matches";
import { VoiceAssignPicker } from "@/expenses/ui/voice/voice-assign-picker";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { Person } from "@/people/domain/person";
import { matchSpokenName } from "@/people/domain/spoken-name";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { NewPersonCircle } from "@/people/ui/person-tile";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

interface VoiceReviewParticipantsProps {
  participants: SpokenExpense["participants"];
  me: Person;
  inGroup: boolean;
  matches: VoiceParticipantMatches;
}

function ParticipantFace({ spokenName, person }: { spokenName: string; person: ResolvedParticipant | null }) {
  if (person === null) return <UserAvatar id={spokenName} name={spokenName} avatarUrl={null} size="sm" />;
  if (person.type === "member") {
    return <UserAvatar id={person.userId} name={person.name} avatarUrl={person.avatarUrl} size="sm" />;
  }
  if (person.guestId === undefined) return <NewPersonCircle size="sm" icon={<UserPlus />} />;
  return <GuestAvatar id={person.guestId} name={person.name} size="sm" />;
}

export function VoiceReviewParticipants({ participants, me, inGroup, matches }: VoiceReviewParticipantsProps) {
  const { candidates, resolved, expandedIdx, setExpandedIdx, matchToPerson, matchAsGuest, clearMatch } = matches;
  if (participants.length === 0) {
    return (
      <p className="py-3 text-right text-sm text-muted-foreground">
        Só você por enquanto. Dá pra adicionar pessoas no próximo passo.
      </p>
    );
  }
  return (
    <ul className="w-full divide-y divide-dashed divide-border">
      {participants.map((participant, index) => {
        const person = resolved[index];
        const suggestedHandle = participant.matchedHandle === VOICE_SELF_HANDLE ? null : participant.matchedHandle;
        let status = "Não identificado";
        if (person?.type === "guest") status = person.guestId === undefined ? "Novo convidado" : "Convidado existente";
        else if (person) status = `@${person.handle}`;
        else if (suggestedHandle) status = `@${suggestedHandle} ?`;
        const ranking = person ? null : matchSpokenName(participant.spokenName, candidates);
        return (
          <li key={index} className="flex flex-wrap items-center gap-2 py-2">
            <ParticipantFace spokenName={participant.spokenName} person={person} />
            <div className="min-w-0 flex-1 basis-16">
              <p className="break-words text-sm font-medium">{participant.spokenName}</p>
              <p
                className={cn(
                  "break-all text-xs text-muted-foreground",
                  !person && !suggestedHandle && "text-warning-text",
                )}
              >
                {status}
              </p>
            </div>
            {ranking ? (
              <VoiceAssignPicker
                spokenName={participant.spokenName}
                people={ranking.ranked}
                suggestedCount={ranking.suggested}
                inGroup={inGroup}
                me={me}
                open={expandedIdx === index}
                onOpenChange={(open) => setExpandedIdx(open ? index : null)}
                onPickPerson={(candidate) => matchToPerson(index, candidate)}
                onPickMe={() => matchToPerson(index, me)}
                onAddGuest={() => matchAsGuest(index)}
              />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ml-auto"
                aria-label={`Alterar ${participant.spokenName}`}
                onClick={() => clearMatch(index)}
              >
                Alterar
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
