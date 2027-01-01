export function rememberLast<State, Result>(
  inputsOf: (state: State) => readonly unknown[],
  compute: (state: State) => Result,
): (state: State) => Result {
  let last: { inputs: readonly unknown[]; result: Result } | null = null;
  return (state) => {
    const inputs = inputsOf(state);
    if (last?.inputs.every((input, index) => input === inputs[index])) return last.result;
    const result = compute(state);
    last = { inputs, result };
    return result;
  };
}
