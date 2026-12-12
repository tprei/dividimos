-- Initial schema of the end-to-end encrypted ledger.

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();

CREATE POLICY assignment_room_broadcast_authz ON realtime.messages AS PERMISSIVE FOR SELECT TO anon, authenticated USING (((extension = 'broadcast'::text) AND assignment_room_topic_allowed(realtime.topic())));

CREATE POLICY group_broadcast_authz ON realtime.messages AS PERMISSIVE FOR SELECT TO authenticated USING (
CASE
    WHEN (realtime.topic() ~~ 'user:%'::text) THEN ((("substring"(realtime.topic(), '^user:([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})$'::text))::uuid = auth.uid()) AND current_user_is_active())
    ELSE current_user_is_member(("substring"(realtime.topic(), '^(?:group|chat):([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})$'::text))::uuid)
END);
