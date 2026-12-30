import { afterEach } from "vitest";

/**
 * Errors that a passing test hides: a screen that crashed after the last assertion, and a mock without an export the
 * app now calls, which sends the app down its error path. Neither is ever what a test is about, so both fail it.
 */
const swallowed: unknown[] = [];

const MISSING_FROM_MOCK = /^\[vitest\] No ".+" export is defined on the ".+" mock/;

function missingFromMock(value: unknown): value is Error {
  return value instanceof Error && MISSING_FROM_MOCK.test(value.message);
}

// Vitest throws the mock error inside the app, and the code that handles errors there only logs it.
for (const level of ["error", "warn"] as const) {
  const print = console[level];
  console[level] = (...args: unknown[]) => {
    swallowed.push(...args.filter(missingFromMock));
    print(...args);
  };
}

if (typeof window !== "undefined") {
  window.addEventListener("error", ({ error, message }) => swallowed.push(error ?? new Error(message)));
}

afterEach(() => {
  const [first] = swallowed.splice(0);
  if (first !== undefined) throw first;
});
