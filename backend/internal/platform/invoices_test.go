package platform

import (
	"testing"
	"time"
)

func TestInvoiceNumberIsStableWithinACycle(t *testing.T) {
	tenant := "1f2e3d4c-aaaa-bbbb-cccc-dddddddddddd"
	cycleEnd := time.Date(2026, time.December, 31, 12, 0, 0, 0, time.UTC)

	first := invoiceNumberFor(tenant, cycleEnd)
	last := invoiceNumberFor(tenant, cycleEnd.Add(6*time.Hour))

	if first != last {
		t.Fatalf("invoice number changed within a cycle end date: %q vs %q", first, last)
	}
	if first != "INV-1f2e3d4c-20261231" {
		t.Fatalf("unexpected invoice number %q", first)
	}
}

func TestInvoiceNumberDiffersByCycleAndTenant(t *testing.T) {
	tenantA := "1f2e3d4c-aaaa-bbbb-cccc-dddddddddddd"
	tenantB := "9a8b7c6d-aaaa-bbbb-cccc-dddddddddddd"

	firstCycle := invoiceNumberFor(tenantA, time.Date(2026, time.December, 31, 9, 0, 0, 0, time.UTC))
	secondCycle := invoiceNumberFor(tenantA, time.Date(2027, time.March, 31, 9, 0, 0, 0, time.UTC))

	if firstCycle == secondCycle {
		t.Fatalf("different cycles produced the same invoice number %q", firstCycle)
	}
	if invoiceNumberFor(tenantB, time.Date(2026, time.December, 31, 9, 0, 0, 0, time.UTC)) == firstCycle {
		t.Fatalf("different tenants produced the same invoice number %q", firstCycle)
	}
}

// Cycle ends are dates in UTC. A timestamp that is already the next day in
// East Africa is still the previous day in UTC, and the number must follow the
// UTC date so every instance agrees.
func TestInvoiceNumberUsesUTCDate(t *testing.T) {
	eastAfrica := time.FixedZone("EAT", 3*60*60)
	// 2027-01-01 01:00 EAT is 2026-12-31 22:00 UTC.
	cycleEnd := time.Date(2027, time.January, 1, 1, 0, 0, 0, eastAfrica)

	got := invoiceNumberFor("1f2e3d4c-aaaa", cycleEnd)
	if got != "INV-1f2e3d4c-20261231" {
		t.Fatalf("expected the UTC date 20261231, got %q", got)
	}
}

func TestPlanCyclePrice(t *testing.T) {
	cases := []struct {
		name                    string
		cycle                   string
		termly, monthly, yearly float64
		want                    float64
	}{
		{name: "term uses termly price", cycle: "TERM", termly: 30000, monthly: 10000, yearly: 100000, want: 30000},
		{name: "year uses yearly price", cycle: "YEARLY", termly: 30000, monthly: 10000, yearly: 100000, want: 100000},
		{name: "term falls back to monthly", cycle: "TERM", termly: 0, monthly: 10000, yearly: 100000, want: 10000},
		{name: "year falls back to termly", cycle: "YEARLY", termly: 30000, monthly: 10000, yearly: 0, want: 30000},
		{name: "free plan bills nothing", cycle: "TERM", termly: 0, monthly: 0, yearly: 0, want: 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := planCyclePrice(tc.cycle, tc.termly, tc.monthly, tc.yearly); got != tc.want {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}
