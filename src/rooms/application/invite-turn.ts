const lastTurns = new Map<string, Promise<unknown>>();

export function inInviteTurn<T>(roomId: string, replaceInvite: () => Promise<T>): Promise<T> {
  const turn = (lastTurns.get(roomId) ?? Promise.resolve()).then(replaceInvite, replaceInvite);
  lastTurns.set(roomId, turn);
  return turn;
}
