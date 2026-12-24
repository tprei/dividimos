import { loadGroup } from "@/groups/application/load-group";
import { currentSession, type Session } from "@/shared/backend/session";
import { catchUpMemberships } from "./live-broadcasts";

/**
 * The topics opened together. Every channel reports a first status
 * (SUBSCRIBED, CHANNEL_ERROR, TIMED_OUT, or CLOSED when removed), so a slow
 * channel delays only its own pass.
 */
export type JoinPass = {
  session: Session;
  pending: Set<symbol>;
  tokensByGroup: Map<string, symbol>;
  joinedGroupIds: Set<string>;
  joinedUser: boolean;
};

/** Reads what was missed while the topics were closed, once per pass. */
export function trackTopicJoins() {
  let passes: JoinPass[] = [];
  let stopped = false;

  function settle(pass: JoinPass, token: symbol, subscribed: boolean, groupId: string | null): void {
    if (stopped || !pass.pending.delete(token)) return;
    if (subscribed) {
      if (groupId === null) pass.joinedUser = true;
      else pass.joinedGroupIds.add(groupId);
    }
    if (pass.pending.size > 0) return;
    passes = passes.filter((candidate) => candidate !== pass);
    if (!pass.session.isCurrent()) return;
    if (pass.joinedUser || pass.joinedGroupIds.size > 1) {
      catchUpMemberships();
      return;
    }
    const [only] = pass.joinedGroupIds;
    if (only !== undefined) void loadGroup(only).catch(() => {});
  }

  return {
    settle,
    begin(): JoinPass {
      passes = passes.filter((pass) => pass.session.isCurrent());
      return {
        session: currentSession(),
        pending: new Set(),
        tokensByGroup: new Map(),
        joinedGroupIds: new Set(),
        joinedUser: false,
      };
    },
    expect(pass: JoinPass, groupId: string | null): symbol {
      const token = Symbol();
      pass.pending.add(token);
      if (groupId !== null) pass.tokensByGroup.set(groupId, token);
      return token;
    },
    commit(pass: JoinPass): void {
      if (pass.pending.size > 0) passes.push(pass);
    },
    dropGroup(groupId: string): void {
      for (const pass of passes) {
        const token = pass.tokensByGroup.get(groupId);
        if (token === undefined) continue;
        pass.tokensByGroup.delete(groupId);
        pass.joinedGroupIds.delete(groupId);
        settle(pass, token, false, null);
      }
    },
    clear(): void {
      passes = [];
    },
    stop(): void {
      stopped = true;
    },
  };
}
