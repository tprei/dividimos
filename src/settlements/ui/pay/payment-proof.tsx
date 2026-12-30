/** The comprovante stays in sight while the amount is checked against it. */
export function PaymentProof({ url }: { url: string }) {
  return (
    <div className="relative mx-4 mt-3 mb-2 shrink-0 overflow-hidden rounded-panel border border-border bg-card">
      <div
        role="region"
        aria-label="Comprovante"
        tabIndex={0}
        className="max-h-44 overflow-y-auto overscroll-contain rounded-panel outline-none [scrollbar-width:none] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset compact:max-h-28"
      >
        <img src={url} alt="Comprovante que você compartilhou" className="w-full" />
      </div>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-card compact:h-5"
      />
    </div>
  );
}
