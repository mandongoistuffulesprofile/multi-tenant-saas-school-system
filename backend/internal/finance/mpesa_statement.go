package finance

import (
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// M-Pesa statement import is the recovery path for C2B confirmations that never
// reached the callback URL (network loss, Safaricom outage, wrong callback set).
// The bursar exports the Paybill statement from the M-Pesa portal as CSV and
// uploads it here. Incoming rows are written to mpesa_inbox with the same
// ON CONFLICT (tenant_id, trans_id) idempotence as the live callback, so the
// allocation worker or the ledger's manual reconcile action finishes the job.
// Withdrawals, reversed/failed rows and zero amounts are ignored.

const (
	maxStatementRows  = 5000
	maxStatementBytes = 2 << 20 // 2 MiB
)

type statementLine struct {
	Receipt string
	Time    time.Time
	BillRef string
	MSISDN  string
	Name    string
	Amount  money.Decimal
	Raw     map[string]string
}

type statementParseResult struct {
	Lines   []statementLine
	Skipped int
	Errors  []string
}

type statementColumn struct {
	receipt, timeCol, details, paidIn, status, billRef, phone, name int
}

var mpesaAmountPattern = regexp.MustCompile(`^\d+(\.\d{1,2})?$`)

var statementTimeLayouts = []string{
	"2006-01-02 15:04:05",
	"2006-01-02 15:04",
	"2006-01-02T15:04:05",
	"2006-01-02",
	"2/1/2006 15:04:05",
	"2/1/2006 15:04",
	"02/01/2006 15:04:05",
	"02/01/2006 15:04",
	"1/2/2006 15:04",
	"01/02/2006 15:04",
	"2/1/06 15:04",
	"1/2/06 15:04",
}

func normalizeHeader(h string) string {
	h = strings.TrimPrefix(h, "\ufeff")
	h = strings.ToLower(strings.TrimSpace(h))
	h = strings.ReplaceAll(h, ".", "")
	h = strings.ReplaceAll(h, "_", " ")
	return strings.Join(strings.Fields(h), " ")
}

func findStatementColumns(header []string) (statementColumn, error) {
	col := statementColumn{receipt: -1, timeCol: -1, details: -1, paidIn: -1, status: -1, billRef: -1, phone: -1, name: -1}
	for i, raw := range header {
		h := normalizeHeader(raw)
		switch {
		case col.receipt < 0 && (h == "receipt no" || h == "receipt number" || h == "receipt" || h == "trans id" || h == "transaction id" || h == "mpesa receipt"):
			col.receipt = i
		case col.timeCol < 0 && (strings.Contains(h, "completion time") || h == "transaction time" || h == "trans time" || h == "date" || h == "date time"):
			col.timeCol = i
		case col.details < 0 && (h == "details" || h == "description" || h == "narration"):
			col.details = i
		case col.paidIn < 0 && (h == "paid in" || h == "paidin" || h == "paid in amount" || h == "credit" || h == "credit amount"):
			col.paidIn = i
		case col.status < 0 && (h == "transaction status" || h == "status"):
			col.status = i
		case col.billRef < 0 && (h == "bill ref" || h == "bill reference" || h == "billref" || h == "bill ref number" || h == "account reference" || h == "account" || h == "account no"):
			col.billRef = i
		case col.phone < 0 && (h == "msisdn" || h == "phone" || h == "phone number" || h == "sender phone" || h == "payer phone"):
			col.phone = i
		case col.name < 0 && (h == "sender name" || h == "payer name" || h == "name"):
			col.name = i
		}
	}
	if col.receipt < 0 || col.paidIn < 0 {
		return col, errors.New("statement needs a receipt column (Receipt No.) and an incoming amount column (Paid In)")
	}
	return col, nil
}

func cell(row []string, idx int) string {
	if idx < 0 || idx >= len(row) {
		return ""
	}
	return strings.TrimSpace(row[idx])
}

func parseStatementTime(raw string) (time.Time, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}, false
	}
	// Safaricom sometimes exports "2026-01-15 10:20:30 +0300" or with a trailing timezone name.
	raw = strings.Join(strings.Fields(raw), " ")
	for _, layout := range statementTimeLayouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

func cleanStatementAmount(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, ",", "")
	s = strings.ReplaceAll(s, " ", "")
	s = strings.TrimPrefix(s, "KES")
	s = strings.TrimPrefix(s, "+")
	return strings.TrimSpace(s)
}

// ParseMpesaStatementCSV reads a Safaricom M-Pesa statement CSV and returns the
// incoming, completed payments. It accepts the common header spellings from the
// portal export. Withdrawal, failed, reversed and zero-value rows are counted as
// skipped; malformed rows are reported by CSV line number.
func ParseMpesaStatementCSV(r io.Reader) (statementParseResult, error) {
	res := statementParseResult{Lines: make([]statementLine, 0)}
	reader := csv.NewReader(r)
	reader.FieldsPerRecord = -1
	reader.TrimLeadingSpace = true
	reader.LazyQuotes = true

	header, err := reader.Read()
	if err == io.EOF {
		return res, errors.New("statement is empty")
	}
	if err != nil {
		return res, fmt.Errorf("could not read statement header: %w", err)
	}
	col, err := findStatementColumns(header)
	if err != nil {
		return res, err
	}
	headers := make([]string, len(header))
	for i, h := range header {
		headers[i] = normalizeHeader(h)
	}

	lineNo := 1
	for {
		row, err := reader.Read()
		if err == io.EOF {
			break
		}
		lineNo++
		if err != nil {
			if len(res.Errors) < 25 {
				res.Errors = append(res.Errors, fmt.Sprintf("line %d: malformed CSV row", lineNo))
			}
			res.Skipped++
			continue
		}
		if len(row) == 0 || strings.TrimSpace(strings.Join(row, "")) == "" {
			continue
		}
		if len(res.Lines) >= maxStatementRows {
			return res, fmt.Errorf("statement has more than %d rows; split it into smaller files", maxStatementRows)
		}

		status := strings.ToLower(cell(row, col.status))
		if status != "" && !strings.Contains(status, "complet") && !strings.Contains(status, "success") {
			res.Skipped++ // failed, reversed, cancelled
			continue
		}

		rawAmount := cleanStatementAmount(cell(row, col.paidIn))
		if rawAmount == "" || rawAmount == "0" || rawAmount == "0.0" || rawAmount == "0.00" {
			res.Skipped++ // withdrawal or zero-value row
			continue
		}
		if !mpesaAmountPattern.MatchString(rawAmount) {
			if len(res.Errors) < 25 {
				res.Errors = append(res.Errors, fmt.Sprintf("line %d: paid-in amount %q is not a plain KES amount", lineNo, cell(row, col.paidIn)))
			}
			continue
		}
		amount := money.New(rawAmount)
		if !amount.IsPositive() || amount.IntPart() > 9_999_999_999 {
			if len(res.Errors) < 25 {
				res.Errors = append(res.Errors, fmt.Sprintf("line %d: paid-in amount %q is out of range", lineNo, cell(row, col.paidIn)))
			}
			continue
		}

		receipt := strings.ToUpper(cell(row, col.receipt))
		if receipt == "" || len(receipt) > 64 {
			if len(res.Errors) < 25 {
				res.Errors = append(res.Errors, fmt.Sprintf("line %d: missing or too-long receipt number", lineNo))
			}
			continue
		}

		t, ok := parseStatementTime(cell(row, col.timeCol))
		if col.timeCol >= 0 && !ok {
			if len(res.Errors) < 25 {
				res.Errors = append(res.Errors, fmt.Sprintf("line %d: could not read completion time %q", lineNo, cell(row, col.timeCol)))
			}
			continue
		}
		if !ok {
			t = time.Now().UTC()
		}

		billRef := cell(row, col.billRef)
		if billRef == "" {
			billRef = cell(row, col.details)
		}
		if len(billRef) > 64 {
			billRef = billRef[:64]
		}
		phone := strings.Map(func(r rune) rune {
			if r >= '0' && r <= '9' || r == '+' {
				return r
			}
			return -1
		}, cell(row, col.phone))
		if len(phone) > 20 {
			phone = phone[:20]
		}
		name := cell(row, col.name)
		if len(name) > 64 {
			name = name[:64]
		}

		raw := make(map[string]string, len(headers))
		for i, h := range headers {
			if i < len(row) && h != "" {
				raw[h] = strings.TrimSpace(row[i])
			}
		}
		raw["source"] = "statement_import"
		raw["csv_line"] = fmt.Sprint(lineNo)

		res.Lines = append(res.Lines, statementLine{
			Receipt: receipt,
			Time:    t,
			BillRef: billRef,
			MSISDN:  phone,
			Name:    name,
			Amount:  amount,
			Raw:     raw,
		})
	}
	return res, nil
}

// ImportMpesaStatement accepts {"csv": "..."} and optionally {"dry_run": true}.
// Dry-run parses and reports counts without writing anything.
func (h *Handler) ImportMpesaStatement(c *gin.Context) {
	var req struct {
		CSV    string `json:"csv"`
		DryRun bool   `json:"dry_run"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if len(strings.TrimSpace(req.CSV)) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_STATEMENT", "message": "Paste or upload the M-Pesa statement CSV"})
		return
	}
	if len(req.CSV) > maxStatementBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"code": "STATEMENT_TOO_LARGE", "message": "Statement file is larger than 2 MB"})
		return
	}

	parsed, err := ParseMpesaStatementCSV(strings.NewReader(req.CSV))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_STATEMENT", "message": err.Error()})
		return
	}

	result := gin.H{
		"dry_run":     req.DryRun,
		"ready":       len(parsed.Lines),
		"skipped":     parsed.Skipped,
		"invalid":     len(parsed.Errors),
		"errors":      parsed.Errors,
		"imported":    0,
		"duplicates":  0,
	};
	if req.DryRun {
		c.JSON(http.StatusOK, result)
		return
	}

	tenantID := c.GetString("tenant_id")
	q := middleware.TxFromContext(c.Request.Context())
	if q == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "NO_TRANSACTION", "message": "Tenant transaction is not available"})
		return
	}

	imported, duplicates := 0, 0
	for _, line := range parsed.Lines {
		payload, err := json.Marshal(line.Raw)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "IMPORT_FAILED", "message": "Could not encode statement row"})
			return
		}
		name := line.Name
		if name == "" {
			name = "STATEMENT"
		}
		var id string
		err = q.QueryRow(
			`INSERT INTO mpesa_inbox
				(tenant_id, trans_id, trans_time, trans_amount, business_short_code,
				 bill_ref_number, msisdn, first_name, raw_payload)
			 VALUES ($1, $2, $3, $4::numeric, 'STATEMENT', $5, $6, $7, $8::jsonb)
			 ON CONFLICT (tenant_id, trans_id) DO NOTHING
			 RETURNING id::text`,
			tenantID, line.Receipt, line.Time.UTC().Format("2006-01-02 15:04:05"),
			line.Amount.StringFixed(2), line.BillRef, line.MSISDN, name, string(payload),
		).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			duplicates++
			continue
		}
		if err != nil {
			validation.DBError(c, err)
			return
		}
		imported++
	}

	result["imported"] = imported
	result["duplicates"] = duplicates
	c.JSON(http.StatusOK, result)
}
