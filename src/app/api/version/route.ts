export const dynamic = "force-static";

/** Which deployment is live. Built into each one, so the answer changes when the domain moves to the next. */
export function GET(): Response {
  return Response.json({ version: process.env.NEXT_PUBLIC_APP_VERSION || null });
}
