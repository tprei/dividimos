import * as z from "zod/mini";

const ANSWER_WITHIN_MS = 5_000;
const VersionAnswer = z.object({ version: z.nullable(z.string()) });

/** Which version is live. Null when the phone is offline, the server doesn't say it in time, or `signal` ends first. */
export async function readLiveVersion(signal: AbortSignal): Promise<string | null> {
  const question = new AbortController();
  const end = () => question.abort();
  const deadline = setTimeout(end, ANSWER_WITHIN_MS);
  signal.addEventListener("abort", end);
  try {
    // Without the version header that Next sends on its own requests, so Vercel answers from the live deployment.
    const response = await fetch("/api/version", { cache: "no-store", signal: question.signal });
    const answer = VersionAnswer.safeParse(await response.json());
    return answer.success && !question.signal.aborted ? answer.data.version : null;
  } catch {
    return null;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", end);
  }
}
