-- A deleted auth.sessions row must end API access immediately: the access
-- token stamped with that session stays cryptographically valid until it
-- expires, so current_user_id() rechecks the session_id claim on every call.
-- Tokens without the claim are unaffected; a malformed claim is treated as
-- revoked because no session row could ever carry it. The advisory lock
-- below is the delete-race contract from 20261001100200: current_user_id
-- takes the account's deletion advisory key in shared mode, delete_account
-- holds the same key exclusively for its whole transaction, so an RPC that
-- starts during a deletion waits and then re-reads deleted_at, and one
-- already running finishes before deletion begins. Shared holders never
-- conflict with each other, and advisory locks never interact with row
-- locks, so concurrent RPCs by the same user and peer RPCs that lock user
-- rows keep their previous behavior. Advisory locks are permitted in the
-- read-only transactions PostgREST uses for STABLE reads.
CREATE OR REPLACE FUNCTION public.current_user_id() RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_session_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(v_user_id::text, 27110200));
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_user_id AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;
  BEGIN
    v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  EXCEPTION
    WHEN invalid_text_representation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END;
  IF v_session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = v_session_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END IF;
  RETURN v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.current_user_id() FROM PUBLIC, anon, authenticated;
