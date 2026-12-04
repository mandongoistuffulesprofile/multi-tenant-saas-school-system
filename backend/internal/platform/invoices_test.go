package platform

import (
	"testing"
	"time"
)

func TestInvoiceNumberIsStableWithinMonth(t *testing.T) {
	tenant := "1f2e3d4c-aaaa-bbbb-cccc-dddddddddddd"

	first := invoiceNumberFor(tenant, time.Date(2026, time.December, 1, 0, 0, 0, 0, time.UTC))
	last := invoiceNumberFor(tenant, time.Date(2026, time.December, 28, 16, 30, 0, 0, time.UTC))

	if first != last {
		t.Fatalf("invoice number changed within a month: %q vs %q", first, last)
	}
	if first != "INV-1f2e3d4c-202612" {
		t.Fatalf("unexpected invoice number %q", first)
	}
}

func TestInvoiceNumberDiffersByMonthAndTenant(t *testing.T) {
	tenantA := "1f2e3d4c-aaaa-bbbb-cccc-dddddddddddd"
	tenantB := "9a8b7c6d-aaaa-bbbb-cccc-dddddddddddd"

	december := invoiceNumberFor(tenantA, time.Date(2026, time.December, 15, 9, 0, 0, 0, time.UTC))
	january := invoiceNumberFor(tenantA, time.Date(2027, time.January, 3, 9, 0, 0, 0, time.UTC))

	if december == january {
		t.Fatalf("different months produced the same invoice number %q", december)
	}
	if invoiceNumberFor(tenantB, time.Date(2026, time.December, 15, 9, 0, 0, 0, time.UTC)) == december {
		t.Fatalf("different tenants produced the same invoice number %q", december)
	}
}

// Periods are calendar months in UTC. A timestamp that is already the next
// month in East Africa is still the previous month in UTC, and the number must
// follow the UTC month so every instance agrees.
func TestInvoicePeriodStartUsesUTC(t *testing.T) {
	eastAfrica := time.FixedZone("EAT", 3*60*60)
	// 2027-01-01 01:00 EAT is 2026-12-31 22:00 UTC.
	start := invoicePeriodStart(time.Date(2027, time.January, 1, 1, 0, 0, 0, eastAfrica))

	if start.Location() != time.UTC {
		t.Fatalf("period start should be UTC, got %v", start.Location())
	}
	if start.Year() != 2026 || start.Month() != time.December {
		t.Fatalf("expected December 2026 in UTC, got %s", start.Format("2006-01"))
	}
	if start.Day() != 1 || start.Hour() != 0 || start.Minute() != 0 {
		t.Fatalf("expected the first instant of the month, got %s", start)
	}
}
