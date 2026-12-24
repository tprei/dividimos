export type EventKind =
  | "expense_created"
  | "expense_edited"
  | "expense_deleted"
  | "expense_restored"
  | "settlement_recorded"
  | "settlement_voided"
  | "member_invited"
  | "member_joined"
  | "member_left"
  | "member_removed"
  | "guest_claimed"
  | "assignment_room_opened"
  | "nudge";
