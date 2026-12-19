package finance

import (
	"strings"
	"testing"
)

func TestParseMpesaStatementCSV(t *testing.T) {
	csv := "\ufeffReceipt No.,Completion Time,Details,Transaction Status,Paid In,Withdrawn,Balance\n" +
		"SKL1ABC,2026-01-15 10:20:30,ADM-001 Fees,Completed,\"12,500.00\",,50000.00\n" +
		"SKL2DEF,15/01/2026 11:00,ADM-002,Completed,3000.50,,53000.00\n" +
		"SKL3GHI,2026-01-15 12:00,Withdrawal,Completed,,2000.00,51000.00\n" +
		"SKL4JKL,2026-01-15 12:05,ADM-003,Reversed,500.00,,51000.00\n" +
		"SKL5MNO,2026-01-15 12:10,ADM-004,Completed,abc,,51000.00\n" +
		"SKL6PQR,not-a-date,ADM-005,Completed,100.00,,51000.00\n"

	res, err := ParseMpesaStatementCSV(strings.NewReader(csv))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(res.Lines) != 2 {
		t.Fatalf("want 2 incoming lines, got %d (%+v)", len(res.Lines), res.Lines)
	}
	first := res.Lines[0]
	if first.Receipt != "SKL1ABC" || first.Amount.StringFixed(2) != "12500.00" || first.BillRef != "ADM-001 Fees" {
		t.Errorf("unexpected first line: %+v", first)
	}
	if first.Time.UTC().Format("2006-01-02 15:04:05") != "2026-01-15 10:20:30" {
		t.Errorf("unexpected time: %v", first.Time)
	}
	second := res.Lines[1]
	if second.Receipt != "SKL2DEF" || second.Amount.StringFixed(2) != "3000.50" {
		t.Errorf("unexpected second line: %+v", second)
	}
	if res.Skipped != 2 {
		t.Errorf("want 2 skipped rows (withdrawal + reversed), got %d", res.Skipped)
	}
	if len(res.Errors) != 2 {
		t.Errorf("want 2 invalid rows reported, got %d: %v", len(res.Errors), res.Errors)
	}
}

func TestParseMpesaStatementCSVWithBillRefAndChainFormats(t *testing.T) {
	csv := "Receipt Number,Transaction Time,Bill Ref Number,Phone Number,Sender Name,Transaction Status,Paid In\n" +
		"SKL7STU,1/5/2026 09:15,ADM-77,254712345678,Jane Wanjiku,Completed,1500\n"

	res, err := ParseMpesaStatementCSV(strings.NewReader(csv))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(res.Lines) != 1 {
		t.Fatalf("want 1 line, got %d (%v)", len(res.Lines), res.Errors)
	}
	line := res.Lines[0]
	if line.BillRef != "ADM-77" || line.MSISDN != "254712345678" || line.Name != "Jane Wanjiku" {
		t.Errorf("unexpected line fields: %+v", line)
	}
	if line.Time.Format("2006-01-02") != "2026-05-01" && line.Time.Format("2006-01-02") != "2026-01-05" {
		t.Errorf("unexpected parsed date: %v", line.Time)
	}
}

func TestParseMpesaStatementCSVRejectsMissingColumns(t *testing.T) {
	_, err := ParseMpesaStatementCSV(strings.NewReader("Receipt No.,Details\nSKL1,foo\n"))
	if err == nil {
		t.Fatal("want error for statement without a paid-in column")
	}
	if !strings.Contains(err.Error(), "Paid In") {
		t.Errorf("error should name the missing column, got %v", err)
	}
}

func TestParseMpesaStatementCSVEmpty(t *testing.T) {
	if _, err := ParseMpesaStatementCSV(strings.NewReader("")); err == nil {
		t.Fatal("want error for empty statement")
	}
}
