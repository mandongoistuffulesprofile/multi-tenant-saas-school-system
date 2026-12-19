import { formatMoney, type MoneyInput } from "../lib/money";

/**
 * Standardized Kenyan shilling formatter: KES 14,500.00
 *
 * Uses the exact decimal formatter rather than Intl/Number so a large or
 * fractional amount never loses digits on the way to the screen. This keeps
 * fee statements, invoices and receipts consistent with the API's decimal
 * strings.
 */
export function formatKES(amount: MoneyInput): string {
  return `KES ${formatMoney(amount)}`;
}
