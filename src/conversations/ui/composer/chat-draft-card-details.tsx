import { Receipt, Users } from "lucide-react";
import { Money } from "@/shared/ui/money";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";

interface ChatDraftCardDetailsProps {
  result: TypedExpense;
}

export function ChatDraftCardDetails({ result }: ChatDraftCardDetailsProps) {
  const hasAmount = result.amountCents > 0;
  const hasItems = result.items.length > 0;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Receipt className="h-4 w-4 text-muted-foreground" />
        <span className="font-medium" data-testid="draft-title">
          {result.title || "Sem título"}
        </span>
        {result.merchantName && (
          <span className="text-xs text-muted-foreground">
            — {result.merchantName}
          </span>
        )}
      </div>

      <div className="flex items-center gap-4">
        {hasAmount && (
          <span data-testid="draft-amount"><Money cents={result.amountCents} size="lg" /></span>
        )}
        <span className="text-xs text-muted-foreground" data-testid="draft-split-type">
          {result.splitType === "equal" ? "Divisão igual" : "Divisão personalizada"}
        </span>
      </div>

      {result.splitType === "custom" && (
        <div className="text-xs text-muted-foreground" data-testid="draft-allocations">
          {result.allocations.length === 2 ? (
            <div className="space-y-0.5">
              {result.allocations.map((allocation) => (
                <div
                  key={allocation.participantHandle}
                  className="flex items-center justify-between"
                >
                  <span>
                    {allocation.participantHandle === "SELF"
                      ? "Você"
                      : `@${allocation.participantHandle}`}
                  </span>
                  <Money cents={allocation.shareAmountCents} size="sm" />
                </div>
              ))}
            </div>
          ) : (
            <span data-testid="draft-allocations-undetermined">
              Não foi possível identificar a divisão exata. Edite para ajustar os valores.
            </span>
          )}
        </div>
      )}

      {hasItems && (
        <div className="mt-1 space-y-1">
          {result.items.map((item, i) => (
            <div
              key={i}
              className="flex items-center justify-between text-sm"
            >
              <span className="text-muted-foreground">
                {item.quantity > 1000 ? `${formatExpenseQuantity(item.quantity as ExpenseQuantity)}x ` : ""}
                {item.description}
              </span>
              <Money cents={item.totalCents} size="sm" />
            </div>
          ))}
        </div>
      )}

      {result.participants.length > 0 && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
          <span>
            {result.participants
              .map((p) =>
                p.matchedHandle ? `@${p.matchedHandle}` : p.spokenName,
              )
              .join(", ")}
          </span>
        </div>
      )}

      {result.payerHandle && (
        <div className="text-xs text-muted-foreground" data-testid="draft-payer">
          Pago por{" "}
          {result.payerHandle === "SELF" ? "você" : `@${result.payerHandle}`}
        </div>
      )}
    </div>
  );
}
