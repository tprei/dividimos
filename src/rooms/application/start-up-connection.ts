import { connection } from "@/shared/kernel/connection";

/** Loads the signed-in account's data when a room opens before the app did. */
export const loadSignedInAccount = connection<[], Promise<void>>("loadSignedInAccount");
