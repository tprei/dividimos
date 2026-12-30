import { useCallback, useEffect, useRef, useState } from "react";
import { parseClaimFragment } from "@/groups/domain/claim-link";
import { inviteLinkKeyFromHash } from "@/groups/domain/invite-link-key";
import {
  clearLinkAuthHandoff,
  stageLinkAuthHandoff,
  takeLinkAuthHandoff,
  type LinkAuthDestination,
  type LinkAuthHandoff,
} from "@/account/infrastructure/sign-in-handoff";
import { attachAuthListener, currentSessionUserId } from "@/account/application/sign-in-listener";
import { currentSession, onSessionChange, type Session } from "@/shared/backend/session";

type Capture = { session: Session; link: LinkAuthHandoff | null; returning: boolean; invalid: boolean };
type LinkRecipient = { id: number; session: Session; userId: string | null; link: LinkAuthHandoff | null };

export function useLinkRecipient(destination: LinkAuthDestination, initialUserId?: string | null) {
  const { kind } = destination;
  const token = kind === "invite" ? destination.token : null;
  const path = token === null ? "/claim" : `/join/${token}`;
  const [view, setView] = useState<LinkRecipient | "reopen" | null>(null);
  const nextId = useRef(0);
  const current = useRef<LinkRecipient | null>(null);
  const capture = useRef<Capture | null>(null);
  const reopen = useCallback(() => {
    capture.current = null;
    current.current = null;
    setView("reopen");
  }, []);
  const matches = useCallback((value: LinkRecipient) => current.current === value && value.session.isCurrent(), []);
  const verify = useCallback(
    async (value: LinkRecipient) => {
      if (!matches(value)) return false;
      const userId = await currentSessionUserId().catch(() => undefined);
      if (!matches(value)) return false;
      if (userId === value.userId) return true;
      clearLinkAuthHandoff();
      reopen();
      return false;
    },
    [matches, reopen],
  );

  useEffect(() => {
    let active = true;
    let stopAuth: (() => void) | undefined;
    const stopGeneration = onSessionChange(reopen);
    const handleLocation = (first = false) => {
      const url = new URL(window.location.href);
      if (url.pathname !== path) return;
      const hash = url.hash;
      const marker = url.searchParams.has("handoff");
      if (!first && !hash && !marker) return;
      if (hash || marker || capture.current === null) {
        if (hash || marker) history.replaceState(history.state, "", path);
        let link: LinkAuthHandoff | null = null;
        if (hash) {
          const credential = token === null ? parseClaimFragment(hash.slice(1)) : null;
          const linkKey = token === null ? null : inviteLinkKeyFromHash(token, hash);
          if (credential !== null) link = { kind: "claim", credential };
          if (token !== null && linkKey !== null) link = { kind: "invite", token, linkKey };
        } else if (url.search === "?handoff=1") {
          link = takeLinkAuthHandoff(token === null ? { kind: "claim" } : { kind: "invite", token });
        }
        if (hash || url.search !== "?handoff=1") clearLinkAuthHandoff();
        capture.current = {
          session: currentSession(),
          link,
          returning: marker && !hash,
          invalid: token !== null && !!hash && link === null,
        };
        current.current = null;
      }
      const incoming = capture.current;
      void currentSessionUserId().then(
        (userId) => {
          if (!active || capture.current !== incoming || !incoming.session.isCurrent()) return;
          stopAuth ??= attachAuthListener(reopen, reopen, { userId, preserveRuntimeOnDetach: true });
          if (
            incoming.invalid ||
            (incoming.returning && (userId === null || incoming.link === null)) ||
            (first && initialUserId !== undefined && initialUserId !== userId)
          ) {
            reopen();
            return;
          }
          const value = { id: ++nextId.current, session: incoming.session, userId, link: incoming.link };
          current.current = value;
          setView(value);
        },
        () => {
          if (active && capture.current === incoming) reopen();
        },
      );
      return true;
    };
    const onLocation = () => {
      if (handleLocation()) setView(null);
    };
    handleLocation(true);
    window.addEventListener("hashchange", onLocation);
    window.addEventListener("popstate", onLocation);
    return () => {
      active = false;
      current.current = null;
      stopGeneration();
      stopAuth?.();
      window.removeEventListener("hashchange", onLocation);
      window.removeEventListener("popstate", onLocation);
    };
  }, [kind, path, token, initialUserId, reopen]);

  const leaveFor = async (route: "/auth" | "/auth/unlock", value: LinkRecipient, navigate: (path: string) => void) => {
    if (!(await verify(value)) || !matches(value)) return;
    if (value.link !== null && !stageLinkAuthHandoff(value.link)) {
      reopen();
      return;
    }
    const next = value.link === null ? path : `${path}?handoff=1`;
    navigate(`${route}?next=${encodeURIComponent(next)}`);
  };

  const signIn = async (value: LinkRecipient, navigate: (path: string) => void) => {
    if (value.userId === null) await leaveFor("/auth", value, navigate);
  };

  const unlock = (value: LinkRecipient, navigate: (path: string) => void) => leaveFor("/auth/unlock", value, navigate);

  return { view, matches, verify, signIn, unlock };
}
