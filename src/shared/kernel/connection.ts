/**
 * A call from a lower context to a higher one, which the import rules forbid.
 * The lower context names the call here; `connect-contexts.ts` in the account
 * context supplies every target, so that file lists all of them.
 */
export function connection<Args extends unknown[], Result>(name: string) {
  let target: ((...args: Args) => Result) | null = null;
  return {
    connect(run: (...args: Args) => Result): void {
      target = run;
    },
    call(...args: Args): Result {
      if (target === null) throw new Error(`${name} was called before connect-contexts.ts ran`);
      return target(...args);
    },
  };
}
