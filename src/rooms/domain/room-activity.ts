import type { RecentRoomActivity, RoomSnapshot } from "@/rooms/domain/room";

function orderById(rows: readonly { id: string; ordinal: number }[]): Map<string, number> {
  return new Map(
    rows
      .map((row, index) => ({ row, index }))
      .sort((left, right) => left.row.ordinal - right.row.ordinal || left.index - right.index)
      .map(({ row }, index) => [row.id, index]),
  );
}

export function deriveRoomActivity(
  previous: RoomSnapshot,
  next: RoomSnapshot,
  latest: RecentRoomActivity | null,
  observedAt: number,
): RecentRoomActivity | null {
  const previousParticipants = new Map(previous.participants.map((participant) => [participant.id, participant]));
  const joined = next.participants
    .filter((participant) => !participant.removed && !previousParticipants.has(participant.id))
    .map((participant) => participant.id);
  const removed = next.participants
    .filter((participant) => participant.removed && previousParticipants.get(participant.id)?.removed === false)
    .map((participant) => participant.id);

  if (previous.status !== next.status) {
    return { kind: "status", status: next.status, revision: next.revision, observedAt };
  }

  const previousClaims = new Map(
    previous.claims.map((claim) => [`${claim.itemId}\u0000${claim.participantId}`, claim.ticks]),
  );
  const nextClaims = new Map(next.claims.map((claim) => [`${claim.itemId}\u0000${claim.participantId}`, claim.ticks]));
  const itemPositions = new Map([...orderById(previous.items), ...orderById(next.items)]);
  const participantPositions = new Map([...orderById(previous.participants), ...orderById(next.participants)]);
  const keys = new Set([...previousClaims.keys(), ...nextClaims.keys()]);
  const changes = [...keys]
    .map((key) => {
      const [itemId, participantId] = key.split("\u0000");
      const beforeTicks = previousClaims.get(key) ?? 0;
      const afterTicks = nextClaims.get(key) ?? 0;
      return { itemId, participantId, beforeTicks, afterTicks };
    })
    .filter((change) => change.beforeTicks !== change.afterTicks)
    .sort(
      (left, right) =>
        (itemPositions.get(left.itemId) ?? Number.MAX_SAFE_INTEGER) -
          (itemPositions.get(right.itemId) ?? Number.MAX_SAFE_INTEGER) ||
        (participantPositions.get(left.participantId) ?? Number.MAX_SAFE_INTEGER) -
          (participantPositions.get(right.participantId) ?? Number.MAX_SAFE_INTEGER),
    );
  const removedIds = new Set(removed);
  const removalOnly =
    changes.length === 0 ||
    changes.every(
      (change) => removedIds.has(change.participantId) && change.beforeTicks > 0 && change.afterTicks === 0,
    );
  if (removed.length > 0 && joined.length === 0 && removalOnly) {
    return { kind: "removed", participantIds: removed, revision: next.revision, observedAt };
  }

  if (joined.length > 0 && removed.length === 0 && changes.length === 0) {
    if (latest?.kind === "joined" && observedAt - latest.burstStartedAt <= 1_500) {
      return {
        kind: "joined",
        participantIds: [...new Set([...latest.participantIds, ...joined])],
        burstStartedAt: latest.burstStartedAt,
        revision: next.revision,
        observedAt,
      };
    }
    return {
      kind: "joined",
      participantIds: joined,
      burstStartedAt: observedAt,
      revision: next.revision,
      observedAt,
    };
  }
  if (changes.length > 0 && joined.length === 0 && removed.length === 0) {
    return { kind: "claims", changes, revision: next.revision, observedAt };
  }
  if (joined.length > 0 || removed.length > 0 || changes.length > 0) {
    return { kind: "updated", revision: next.revision, observedAt };
  }
  return latest;
}
