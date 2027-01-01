import type { VoiceCandidate } from "@/expenses/application/voice-people";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import { VoiceReview } from "@/expenses/ui/voice/voice-review";
import type { Person } from "@/people/domain/person";
import type { ExampleSet } from "@/shared/ui/example";

const marina: Person = { id: "marina", handle: "marinap", name: "Marina Prado", avatarUrl: null, isBot: false };
const caio: Person = { id: "caio", handle: "caionunes", name: "Caio Nunes", avatarUrl: null, isBot: false };
const joaoVitor: Person = { id: "joao-vitor", handle: "joaovitor", name: "João Vitor", avatarUrl: null, isBot: false };

function guest(id: string, name: string): VoiceCandidate {
  return { id, name, handle: "", avatarUrl: null, isBot: false, guestLabel: name };
}

const people = [marina, caio, joaoVitor, guest("guest-lu", "Lu"), guest("guest-joao", "João")];

const JOAO_AS_MEMBER: SpokenExpense["participants"][number] = {
  spokenName: "João",
  matchedHandle: joaoVitor.handle,
  confidence: "high",
};

function spoken(...names: string[]): SpokenExpense {
  return {
    title: "Pizza",
    amountCents: 18_600,
    expenseType: "single_amount",
    items: [],
    participants: names.map((spokenName) => ({ spokenName, matchedHandle: null, confidence: "low" })),
    merchantName: null,
  };
}

function Review({ result }: { result: SpokenExpense }) {
  return (
    <VoiceReview
      result={result}
      me={marina}
      people={people}
      inGroup
      onConfirm={() => undefined}
      onCancel={() => undefined}
    />
  );
}

export const voiceReviewExamples: ExampleSet = {
  slug: "voice-review",
  name: "VoiceReview",
  group: "shared",
  source: "src/expenses/ui/voice/voice-review.tsx",
  useWhen:
    "Use it to check a bill that was spoken before it becomes a draft, and use CheckBill for a bill that was typed.",
  examples: [
    {
      id: "known-people",
      title: "A member and a guest of the group, both known by name",
      render: () => <Review result={spoken("Caio", "Lu")} />,
    },
    {
      id: "same-name",
      title: "A name that a member and a guest share",
      render: () => <Review result={{ ...spoken(), participants: [JOAO_AS_MEMBER] }} />,
    },
    { id: "nobody-else", title: "Nobody else in it", render: () => <Review result={spoken()} /> },
  ],
};
