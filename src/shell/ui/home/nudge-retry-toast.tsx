export function nudgeRetryMessage(onRetry: () => void) {
  return (
    <span className="flex items-center gap-3">
      Não conseguimos entregar o lembrete.
      <button type="button" className="shrink-0 underline" onClick={onRetry}>
        Tentar de novo
      </button>
    </span>
  );
}
