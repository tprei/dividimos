import { RequestError } from "@/shared/kernel/request-error";

const WRITE_DEADLINE_MS = 15_000;

export async function withinDeadline<T>(task: Promise<T>): Promise<T> {
  const expired = Promise.withResolvers<never>();
  const timer = setTimeout(() => expired.reject(new RequestError("network")), WRITE_DEADLINE_MS);
  try {
    return await Promise.race([task, expired.promise]);
  } finally {
    clearTimeout(timer);
  }
}
