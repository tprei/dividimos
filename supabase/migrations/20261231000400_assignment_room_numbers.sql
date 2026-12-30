SET lock_timeout = '5s';

-- Four digits, said out loud, open a room for a few minutes. The server never learns them: lookup is a
-- stretched hash of the number, and invite_ct is the invite link sealed under a key stretched from it.
CREATE TABLE guest_credentials.assignment_room_numbers (
  room_id uuid PRIMARY KEY REFERENCES public.assignment_rooms(id) ON DELETE CASCADE,
  lookup bytea NOT NULL UNIQUE CHECK (octet_length(lookup) = 32),
  join_digest bytea NOT NULL CHECK (octet_length(join_digest) = 32),
  invite_ct bytea NOT NULL CHECK (octet_length(invite_ct) BETWEEN 29 AND 1024),
  expires_at timestamptz NOT NULL
);

CREATE INDEX assignment_room_numbers_expires_at_idx ON guest_credentials.assignment_room_numbers (expires_at);

ALTER TABLE guest_credentials.assignment_room_numbers OWNER TO postgres;
ALTER TABLE guest_credentials.assignment_room_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE guest_credentials.assignment_room_numbers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE guest_credentials.assignment_room_numbers TO service_role;

-- A number works while its room is open and the invite link it carries is still the current one.
CREATE FUNCTION public.live_assignment_room_numbers(p_lookup bytea)
RETURNS TABLE (room_id uuid, invite_ct bytea)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'guest_credentials', 'pg_temp'
AS $$
  SELECT w.room_id, w.invite_ct
  FROM guest_credentials.assignment_room_numbers w
  JOIN public.assignment_rooms r ON r.id = w.room_id AND r.status = 'open'
  JOIN guest_credentials.assignment_room_access a
    ON a.room_id = w.room_id AND a.join_digest = w.join_digest AND a.join_expires_at > clock_timestamp()
  WHERE w.lookup = p_lookup AND w.expires_at > clock_timestamp();
$$;

ALTER FUNCTION public.live_assignment_room_numbers(bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.live_assignment_room_numbers(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.live_assignment_room_numbers(bytea) FROM anon;
REVOKE ALL ON FUNCTION public.live_assignment_room_numbers(bytea) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.live_assignment_room_numbers(bytea) TO service_role;

CREATE FUNCTION public.set_assignment_room_number(p_room_id uuid, p_lookup bytea, p_invite_ct bytea)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'guest_credentials', 'pg_temp'
AS $$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_lifetime interval := interval '5 minutes';
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_lookup IS NULL OR p_invite_ct IS NULL
     OR octet_length(p_lookup) <> 32 OR octet_length(p_invite_ct) NOT BETWEEN 29 AND 1024
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_room_host';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  DELETE FROM guest_credentials.assignment_room_numbers w
  WHERE w.room_id <> p_room_id
    AND (w.expires_at <= clock_timestamp()
      OR (w.lookup = p_lookup AND NOT EXISTS (SELECT 1 FROM public.live_assignment_room_numbers(p_lookup))));

  -- One minute longer than the host sees it, for whoever is still typing.
  BEGIN
    INSERT INTO guest_credentials.assignment_room_numbers AS w (room_id, lookup, join_digest, invite_ct, expires_at)
    SELECT p_room_id, p_lookup, a.join_digest, p_invite_ct, clock_timestamp() + v_lifetime + interval '1 minute'
    FROM guest_credentials.assignment_room_access a
    WHERE a.room_id = p_room_id
    ON CONFLICT (room_id) DO UPDATE
    SET lookup = EXCLUDED.lookup, join_digest = EXCLUDED.join_digest,
        invite_ct = EXCLUDED.invite_ct, expires_at = EXCLUDED.expires_at;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_number_taken';
  END;

  RETURN jsonb_build_object('lifetimeSeconds', extract(epoch FROM v_lifetime)::integer);
END;
$$;

ALTER FUNCTION public.set_assignment_room_number(uuid, bytea, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_assignment_room_number(uuid, bytea, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_assignment_room_number(uuid, bytea, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_assignment_room_number(uuid, bytea, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_assignment_room_number(uuid, bytea, bytea) TO service_role;

CREATE FUNCTION public.find_assignment_room_number(p_lookup bytea)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'guest_credentials', 'pg_temp'
AS $$
DECLARE
  v_invite_ct bytea;
  v_headers json := NULLIF(current_setting('request.headers', true), '')::json;
  v_address text := COALESCE(v_headers->>'cf-connecting-ip', split_part(v_headers->>'x-forwarded-for', ',', 1), 'unknown');
BEGIN
  IF p_lookup IS NULL OR octet_length(p_lookup) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('room-number-guess:' || v_address, 0));
  IF EXISTS (
    SELECT 1 FROM public.rate_limit_counters c
    WHERE c.bucket = 'room_numbers.wrong' AND c.subject = v_address
      AND c.count >= 20 AND c.window_start > now() - interval '1 minute'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_number_rate_limited';
  END IF;

  SELECT live.invite_ct INTO v_invite_ct FROM public.live_assignment_room_numbers(p_lookup) live;
  IF NOT FOUND THEN
    -- Answered rather than raised: an exception would take the count back.
    PERFORM public.increment_rate_limit('room_numbers.wrong', v_address, 20, 60);
    RETURN jsonb_build_object('inviteCt', NULL);
  END IF;

  RETURN jsonb_build_object('inviteCt', '\x' || encode(v_invite_ct, 'hex'));
END;
$$;

ALTER FUNCTION public.find_assignment_room_number(bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.find_assignment_room_number(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_assignment_room_number(bytea) TO anon;
GRANT EXECUTE ON FUNCTION public.find_assignment_room_number(bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.find_assignment_room_number(bytea) TO service_role;

-- Ten thousand numbers are few enough to try them all on a stored row, so it goes as soon as nobody can join.
CREATE FUNCTION guest_credentials.forget_assignment_room_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'guest_credentials', 'pg_temp'
AS $$
BEGIN
  DELETE FROM guest_credentials.assignment_room_numbers WHERE room_id = NEW.id;
  RETURN NULL;
END;
$$;

ALTER FUNCTION guest_credentials.forget_assignment_room_number() OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.forget_assignment_room_number() FROM PUBLIC;
REVOKE ALL ON FUNCTION guest_credentials.forget_assignment_room_number() FROM anon;
REVOKE ALL ON FUNCTION guest_credentials.forget_assignment_room_number() FROM authenticated;
GRANT EXECUTE ON FUNCTION guest_credentials.forget_assignment_room_number() TO service_role;

CREATE TRIGGER assignment_rooms_forget_number
AFTER UPDATE OF status ON public.assignment_rooms
FOR EACH ROW WHEN (NEW.status <> 'open')
EXECUTE FUNCTION guest_credentials.forget_assignment_room_number();
