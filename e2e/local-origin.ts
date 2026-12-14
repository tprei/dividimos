const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export function localOrigin(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is not set.`);
  const url = new URL(value);
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.includes(url.hostname)) {
    throw new Error(`${name} must point at the local stack, not ${url.origin}.`);
  }
  return url.origin;
}
