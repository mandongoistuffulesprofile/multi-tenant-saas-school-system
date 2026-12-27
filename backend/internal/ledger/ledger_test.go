package ledger

import (
	"context"
	"strings"
	"testing"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

func TestIncomeAccountForCategory(t *testing.T) {
	cases := map[string]string{
		"TUITION": "4000", "MEALS": "4010", "BOARDING": "4020",
		"TRANSPORT": "4030", "EXAM": "4040", "ACTIVITY": "4050",
		"UNIFORM": "4060", "PTA": "4070", "CAPITATION": "4080",
		"OTHER": "4090", "CUSTOM": "4090",
	}
	for category, want := range cases {
		if got := IncomeAccountForCategory(category); got != want {
			t.Errorf("IncomeAccountForCategory(%q) = %q, want %q", category, got, want)
		}
	}
}

func TestPaymentAssetAccount(t *testing.T) {
	cases := map[string]string{
		"CASH": "1000", "BANK": "1010", "CHEQUE": "1010",
		"MPESA": "1020", "CREDIT": "4900",
		"IN_KIND_PRODUCE": "INV_FOOD", "IN_KIND": "INV_FOOD",
	}
	for source, want := range cases {
		if got := PaymentAssetAccount(source); got != want {
			t.Errorf("PaymentAssetAccount(%q) = %q, want %q", source, got, want)
		}
	}
}

func TestPostRejectsUnbalancedEntry(t *testing.T) {
	_, err := Post(context.Background(), nil, "tenant", Entry{
		SourceType: "MANUAL",
		Lines: []Line{
			{AccountCode: "1000", Debit: money.New("100.00")},
			{AccountCode: "4090", Credit: money.New("90.00")},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "not balanced") {
		t.Fatalf("expected not balanced error, got %v", err)
	}
}

func TestBaselineHasRequiredCodes(t *testing.T) {
	required := []string{"FEE_RECEIVABLE", "INV_FOOD", "1000", "1010", "1020", "2100", "4000", "4090", "5900"}
	seen := map[string]bool{}
	for _, account := range BaselineChart {
		seen[account.Code] = true
		if account.Type != "ASSET" && account.Type != "LIABILITY" && account.Type != "EQUITY" && account.Type != "INCOME" && account.Type != "EXPENSE" {
			t.Errorf("account %s has invalid type %q", account.Code, account.Type)
		}
	}
	for _, code := range required {
		if !seen[code] {
			t.Errorf("baseline chart is missing %s", code)
		}
	}
}
