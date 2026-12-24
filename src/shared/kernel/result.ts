export type ValidationResult<T, E> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; issue: E }>;
