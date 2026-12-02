package middleware

import (
    "github.com/gin-gonic/gin"
)

// WithFinancialExposure marks the request context so downstream handlers can
// decide whether to expose financial values (invoices, payment totals, fee
// balances) to the current caller.
//
// The flag is deliberately coarse: it is set when a handler has already
// performed a consent or role check that authorizes financial exposure. Other
// handlers that already perform that check themselves should not rely on this
// flag as a substitute for their own authorization.
func WithFinancialExposure(c *gin.Context) {
    c.Set(ContextFinancialExposure, true)
}

// HasFinancialExposure reports whether the current request has been marked as
// authorized for financial exposure.
func HasFinancialExposure(c *gin.Context) bool {
    v, ok := c.Get(ContextFinancialExposure)
    if !ok {
        return false
    }
    b, ok := v.(bool)
    return ok && b
}

const ContextFinancialExposure = "financial_exposure"
