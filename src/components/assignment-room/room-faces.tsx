import { AnimatePresence, motion } from "framer-motion";
import { Plus, Users } from "lucide-react";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { cn } from "@/lib/utils";
import type { AssignmentRoomParticipant } from "@/types/assignment-room";

const pop = { type: "spring", stiffness: 520, damping: 24 } as const;
const MAX_FACES = 3;

/** Stands for the whole table. */
export function TableMark({ size = "sm", className }: { size?: "sm" | "md"; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex items-center justify-center rounded-full bg-muted text-foreground", size === "sm" ? "size-10" : "size-11", className)}>
      <Users className="size-5" />
    </span>
  );
}

/** The dashed place that says a thing is still open. */
export function EmptyPlace({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex size-10 items-center justify-center rounded-full border-2 border-dashed border-muted-foreground/45 text-muted-foreground", className)}>
      <Plus className="size-4.5" strokeWidth={2.5} />
    </span>
  );
}

/** The faces on one thing. The person being marked wears the amber ring. */
export function RoomFaces({ people, marked, roomSize }: {
  people: readonly AssignmentRoomParticipant[];
  marked: readonly string[];
  roomSize: number;
}) {
  if (people.length === 0) return <EmptyPlace />;
  if (people.length === roomSize && roomSize > 2) {
    return <TableMark className={cn(people.some(({ id }) => marked.includes(id)) && "ring-2 ring-primary")} />;
  }
  return (
    <span aria-hidden="true" className="flex items-center -space-x-2">
      <AnimatePresence initial={false} mode="popLayout">
        {people.slice(0, MAX_FACES).map((person) => (
          <motion.span key={person.id} layout="position" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={pop} className={cn("relative flex rounded-full ring-2", marked.includes(person.id) ? "ring-primary" : "ring-card")}>
            <RoomParticipantAvatar id={person.id} person={person} size="sm" />
          </motion.span>
        ))}
      </AnimatePresence>
      {people.length > MAX_FACES && <span className="relative flex size-8 items-center justify-center rounded-full bg-muted text-xs font-semibold ring-2 ring-card">+{people.length - MAX_FACES}</span>}
    </span>
  );
}
