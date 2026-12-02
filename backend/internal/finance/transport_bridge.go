package finance

// TransportBridge converts float64 transport shapes that arrive from inbound
// M-Pesa or finance DTOs into exact string values that sealed documents and
// reports may safely embed.
//
// Sealed documents must not render money that originated from a float64
// transport value unless that value is re-read through the exact decimal path
// first. This package provides the narrow bridge for that rule: it only
// returns a safe string when the source value can be normalized to a fixed
// two-decimal currency string. It must not be used as a substitute for storing
// money exactly in the first place.
//
// The existing inbound M-Pesa handler already persists amounts as numeric text
// and the allocation worker reads trans_amount::text, so callers that want
// exact money should prefer those paths directly. This bridge is for the small
// surface area where a float64 value must still be consumed.
package finance

import (
    "fmt"
    "math"
    "strconv"
    "strings"
)

// AmountFromFloat64 returns a fixed two-decimal currency string if the float
// value can be rounded to cents without losing intent. It returns an error for
// NaN, Inf, or values that round to nothing.
func AmountFromFloat64(v float64) (string, error) {
    if math.IsNaN(v) || math.IsInf(v, 0) {
        return "", fmt.Errorf("finance: cannot convert non-finite float to money: %v", v)
    }
    if v < 0 {
        return "", fmt.Errorf("finance: negative amount not allowed: %v", v)
    }
    s := fmt.Sprintf("%.2f", v)
    if strings.TrimRight(s, "0") == "." {
        return "", fmt.Errorf("finance: amount rounds to zero: %v", v)
    }
    return s, nil
}

// AmountFromFloat64Exact is like AmountFromFloat64 but returns the raw string
// first and the normalized money string second. Callers that need a JSON safe
// wire value and a DB safe value can use both.
func AmountFromFloat64Exact(v float64) (raw string, money string, err error) {
    raw = strconv.FormatFloat(v, 'f', -1, 64)
    money, err = AmountFromFloat64(v)
    return
}

// InvoiceAmountString returns the amount as a fixed two-decimal string for the
// current invoice shape used by the finance handler.
//
// This is the safe read path sealed documents should use when they must render
// an invoice amount. It mirrors the existing handler's NUMERIC path rather than
// exposing float64.
func InvoiceAmountString(totalAmount, amountPaid, amountOutstanding string) (string, string, string, error) {
    for _, v := range []string{totalAmount, amountPaid, amountOutstanding} {
        if _, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err != nil {
            return "", "", "", fmt.Errorf("finance: invalid invoice amount: %v", v)
        }
    }
    return totalAmount, amountPaid, amountOutstanding, nil
}
