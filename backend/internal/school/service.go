package school

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// GetSchoolResponse is the JSON-safe response shape — sql.NullString fields
// are coerced to plain strings so React doesn't receive {String, Valid} objects.
type GetSchoolResponse struct {
	TenantID         string  `json:"tenant_id"`
	SchoolName       string  `json:"school_name"`
	Subdomain        string  `json:"subdomain"`
	KNECCODE         *string `json:"knec_code"`
	KEMISCode        *string `json:"kemis_code"`
	SchoolType       string  `json:"school_type"`
	FundingMode      string  `json:"funding_mode"`
	County           *string `json:"county"`
	SubCounty        *string `json:"sub_county"`
	Address          *string `json:"address"`
	LogoRef          *string `json:"logo_ref"`
	FaviconRef       *string `json:"favicon_ref"`
	StampRef         *string `json:"stamp_ref"`
	HeadSignatureRef *string `json:"head_signature_ref"`
	DefaultLocale    string  `json:"default_locale"`
	HostsJunior      bool    `json:"hosts_junior"`
	LicenseTier      string  `json:"license_tier"`
	PrimaryColor     string  `json:"primary_color"`
	Status           string  `json:"status"`
	CreatedAt        string  `json:"created_at"`
	UpdatedAt        string  `json:"updated_at"`
	IsDemo           bool    `json:"is_demo"`
	NEMISCode        *string `json:"nemis_code"`
	// Institutional identity used on report cards, leaving certificates and
	// M-Pesa receipts. KNEC/KEMIS/NEMIS codes, county and logo/stamp refs
	// already live on schools; these are the remaining MoE/payment fields.
	MoERegistrationNumber *string `json:"moe_registration_number"`
	ZoneWard              *string `json:"zone_ward"`
	KRAPin                *string `json:"kra_pin"`
	MPesaAccountFormat    *string `json:"mpesa_account_format"`
	SchoolMotto           *string `json:"school_motto"`
}

func nullStringPtr(ns sql.NullString) *string {
	if !ns.Valid {
		return nil
	}
	s := ns.String
	return &s
}

type queryer interface {
	Query(query string, args ...interface{}) (*sql.Rows, error)
	QueryRow(query string, args ...interface{}) *sql.Row
	Exec(query string, args ...interface{}) (sql.Result, error)
}

type Service struct {
	database *db.DB
}

func NewService(database *db.DB) *Service {
	return &Service{database: database}
}

func (s *Service) q(ctx context.Context) queryer {
	if tx := middleware.TxFromContext(ctx); tx != nil {
		return tx
	}
	return s.database.DB
}

func (s *Service) GetSchool(ctx context.Context, tenantID string) (*GetSchoolResponse, error) {
	q := s.q(ctx)
	var tid string
	var schoolName string
	var subdomain string
	var knecCode sql.NullString
	var kemisCode sql.NullString
	var schoolType string
	var fundingMode string
	var county sql.NullString
	var subCounty sql.NullString
	var address sql.NullString
	var logoRef sql.NullString
	var faviconRef sql.NullString
	var stampRef sql.NullString
	var headSignatureRef sql.NullString
	var defaultLocale string
	var hostsJunior bool
	var licenseTier string
	var primaryColor string
	var status string
	var createdAt string
	var updatedAt string
	var isDemo bool
	var nisCode sql.NullString
	var moeRegNo, zoneWard, kraPin, mpesaFormat, motto sql.NullString

	err := q.QueryRow(
		`SELECT tenant_id, school_name, subdomain, knec_code, kemis_code, school_type,
			funding_mode, county, sub_county, address, logo_ref, favicon_ref, stamp_ref,
			head_signature_ref, default_locale, hosts_junior, license_tier, primary_color, status,
			created_at, updated_at, is_demo, nemis_code,
			moe_registration_number, zone_ward, kra_pin, mpesa_account_format, school_motto
		 FROM schools WHERE tenant_id = $1`,
		tenantID,
	).Scan(
		&tid, &schoolName, &subdomain, &knecCode, &kemisCode,
		&schoolType, &fundingMode, &county, &subCounty, &address,
		&logoRef, &faviconRef, &stampRef, &headSignatureRef, &defaultLocale, &hostsJunior,
		&licenseTier, &primaryColor, &status, &createdAt, &updatedAt,
		&isDemo, &nisCode,
		&moeRegNo, &zoneWard, &kraPin, &mpesaFormat, &motto,
	)
	if err != nil {
		return nil, err
	}

	return &GetSchoolResponse{
		TenantID:              tid,
		SchoolName:            schoolName,
		Subdomain:             subdomain,
		KNECCODE:              nullStringPtr(knecCode),
		KEMISCode:             nullStringPtr(kemisCode),
		SchoolType:            schoolType,
		FundingMode:           fundingMode,
		County:                nullStringPtr(county),
		SubCounty:             nullStringPtr(subCounty),
		Address:               nullStringPtr(address),
		LogoRef:               nullStringPtr(logoRef),
		FaviconRef:            nullStringPtr(faviconRef),
		StampRef:              nullStringPtr(stampRef),
		HeadSignatureRef:      nullStringPtr(headSignatureRef),
		DefaultLocale:         defaultLocale,
		HostsJunior:           hostsJunior,
		LicenseTier:           licenseTier,
		PrimaryColor:          primaryColor,
		Status:                status,
		CreatedAt:             createdAt,
		UpdatedAt:             updatedAt,
		IsDemo:                isDemo,
		NEMISCode:             nullStringPtr(nisCode),
		MoERegistrationNumber: nullStringPtr(moeRegNo),
		ZoneWard:              nullStringPtr(zoneWard),
		KRAPin:                nullStringPtr(kraPin),
		MPesaAccountFormat:    nullStringPtr(mpesaFormat),
		SchoolMotto:           nullStringPtr(motto),
	}, nil
}

var updatableSchoolFields = map[string]struct{}{
	"school_name":             {},
	"school_type":             {},
	"funding_mode":            {},
	"county":                  {},
	"sub_county":              {},
	"address":                 {},
	"logo_ref":                {},
	"favicon_ref":             {},
	"stamp_ref":               {},
	"head_signature_ref":      {},
	"default_locale":          {},
	"hosts_junior":            {},
	"nemis_code":              {},
	"knec_code":               {},
	"kemis_code":              {},
	"moe_registration_number": {},
	"zone_ward":               {},
	"kra_pin":                 {},
	"mpesa_account_format":    {},
	"school_motto":            {},
	"primary_color":           {},
}

// normalizeNEMIS trims, uppercases and strips spaces so the partial unique
// index (upper(nemis_code)) behaves consistently.
func normalizeNEMIS(code string) string {
	return strings.ToUpper(strings.TrimSpace(strings.ReplaceAll(code, " ", "")))
}

func (s *Service) UpdateSchool(ctx context.Context, tenantID string, updates map[string]interface{}) (*GetSchoolResponse, error) {
	q := s.q(ctx)
	setParts := []string{}
	args := []interface{}{}
	argIndex := 1

	for key, val := range updates {
		if key == "tenant_id" || key == "created_at" || key == "updated_at" {
			continue
		}
		if _, ok := updatableSchoolFields[key]; !ok {
			continue
		}
		if key == "nemis_code" {
			if v, ok := val.(string); ok {
				val = normalizeNEMIS(v)
			}
		}
		setParts = append(setParts, fmt.Sprintf("%s = $%d", key, argIndex))
		args = append(args, val)
		argIndex++
	}

	if len(setParts) == 0 {
		return nil, fmt.Errorf("no updatable fields provided")
	}

	setParts = append(setParts, "updated_at = CURRENT_TIMESTAMP")
	args = append(args, tenantID)

	query := fmt.Sprintf(
		`UPDATE schools SET %s WHERE tenant_id = $%d RETURNING tenant_id, school_name, subdomain, school_type, funding_mode, status, is_demo, nemis_code, primary_color`,
		strings.Join(setParts, ", "), argIndex,
	)

	var tid, schoolName, subdomain, schoolType, fundingMode, status, primaryColor string
	var isDemo bool
	var nemisCode sql.NullString
	err := q.QueryRow(query, args...).Scan(
		&tid, &schoolName, &subdomain, &schoolType, &fundingMode, &status,
		&isDemo, &nemisCode, &primaryColor,
	)
	if err != nil {
		// NEMIS uniqueness is enforced by a partial index; surface it as a
		// dedicated code so the UI can render a fix action without leaking
		// other tenants' data.
		if strings.Contains(err.Error(), "uq_schools_nemis") {
			return nil, fmt.Errorf("NEMIS_CODE_IN_USE")
		}
		return nil, fmt.Errorf("failed to update school: %w", err)
	}

	return &GetSchoolResponse{
		TenantID:     tid,
		SchoolName:   schoolName,
		Subdomain:    subdomain,
		SchoolType:   schoolType,
		FundingMode:  fundingMode,
		Status:       status,
		PrimaryColor: primaryColor,
		IsDemo:       isDemo,
		NEMISCode:    nullStringPtr(nemisCode),
	}, nil
}

// PaymentChannel represents a M-Pesa/payment channel for a school
type PaymentChannel struct {
	ChannelID              string   `json:"channel_id"`
	TenantID               string   `json:"tenant_id"`
	ChannelType            string   `json:"channel_type"` // PAYBILL, TILL, BANK
	ShortcodeOrAccount     string   `json:"shortcode_or_account"`
	Label                  string   `json:"label"`
	Environment            string   `json:"environment"`
	IsDefault              bool     `json:"is_default"`
	Status                 string   `json:"status"`
	ReferenceFormat        string   `json:"reference_format"`
	RoutedFeeCategories    []string `json:"routed_fee_categories"`
	ChannelTokenConfigured bool     `json:"channel_token_configured"`
	C2BRegistered          bool     `json:"c2b_registered"`
	CreatedAt              string   `json:"created_at"`
}

func (s *Service) ListPaymentChannels(ctx context.Context, tenantID string) ([]PaymentChannel, error) {
	q := s.q(ctx)
	rows, err := q.Query(
		`SELECT channel_id, tenant_id, channel_type, shortcode_or_account, label,
			environment, is_default, status, reference_format,
			routed_fee_categories, channel_token, c2b_registered, created_at
		 FROM school_payment_channels WHERE tenant_id = $1 ORDER BY is_default DESC, created_at`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var channels []PaymentChannel
	for rows.Next() {
		var c PaymentChannel
		var cats pq.StringArray
		var token sql.NullString
		if err := rows.Scan(
			&c.ChannelID, &c.TenantID, &c.ChannelType, &c.ShortcodeOrAccount,
			&c.Label, &c.Environment, &c.IsDefault, &c.Status, &c.ReferenceFormat,
			&cats, &token, &c.C2BRegistered, &c.CreatedAt,
		); err != nil {
			return nil, err
		}
		c.RoutedFeeCategories = cats
		c.ChannelTokenConfigured = token.Valid && token.String != ""
		channels = append(channels, c)
	}
	return channels, nil
}

func (s *Service) CreatePaymentChannel(ctx context.Context, tenantID string, ch PaymentChannel) (*PaymentChannel, error) {
	q := s.q(ctx)

	// Generate token server-side; never trust a client-supplied token.
	token := uuid.NewString()

	catsJSON, err := json.Marshal(ch.RoutedFeeCategories)
	if err != nil {
		return nil, err
	}

	err = q.QueryRow(
		`INSERT INTO school_payment_channels (tenant_id, channel_type, shortcode_or_account, label,
			environment, is_default, status, reference_format, routed_fee_categories, channel_token)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		 RETURNING channel_id`,
		tenantID, ch.ChannelType, ch.ShortcodeOrAccount, ch.Label, ch.Environment,
		ch.IsDefault, ch.Status, ch.ReferenceFormat, catsJSON, token,
	).Scan(&ch.ChannelID)
	if err != nil {
		return nil, err
	}
	ch.TenantID = tenantID
	ch.ChannelTokenConfigured = true
	return &ch, nil
}

// RotateChannelToken generates a new channel token and invalidates the old one.
func (s *Service) RotateChannelToken(ctx context.Context, tenantID, channelID string) (string, error) {
	q := s.q(ctx)
	newToken := uuid.NewString()
	_, err := q.Exec(
		`UPDATE school_payment_channels SET channel_token = $1, updated_at = now()
		 WHERE tenant_id = $2 AND channel_id = $3`,
		newToken, tenantID, channelID,
	)
	if err != nil {
		return "", err
	}
	return newToken, nil
}

// FinanceSettings represents school finance configuration
type FinanceSettings struct {
	TenantID             string   `json:"tenant_id"`
	TuitionInvoicing     bool     `json:"tuition_invoicing"`
	OptionalServices     bool     `json:"optional_services"`
	CapitationTracking   bool     `json:"capitation_tracking"`
	AllowedFeeCategories []string `json:"allowed_fee_categories"`
	ArrearsReminders     bool     `json:"arrears_reminders"`
	ReportWithholding    bool     `json:"report_withholding"`
	GateArrearsDenial    bool     `json:"gate_arrears_denial"`
	PresetLabel          string   `json:"preset_label"`
}

func (s *Service) GetFinanceSettings(ctx context.Context, tenantID string) (*FinanceSettings, error) {
	q := s.q(ctx)
	var fs FinanceSettings
	var cats []byte
	err := q.QueryRow(
		`SELECT tenant_id, tuition_invoicing, optional_services, capitation_tracking,
			allowed_fee_categories, arrears_reminders, report_withholding,
			gate_arrears_denial, preset_label
		 FROM school_finance_settings WHERE tenant_id = $1`,
		tenantID,
	).Scan(
		&fs.TenantID, &fs.TuitionInvoicing, &fs.OptionalServices, &fs.CapitationTracking,
		&cats, &fs.ArrearsReminders, &fs.ReportWithholding, &fs.GateArrearsDenial, &fs.PresetLabel,
	)
	if err != nil {
		if err == sql.ErrNoRows {
			// Return defaults
			return &FinanceSettings{
				TenantID:             tenantID,
				TuitionInvoicing:     false,
				OptionalServices:     false,
				CapitationTracking:   false,
				AllowedFeeCategories: []string{},
				ArrearsReminders:     true,
				ReportWithholding:    false,
				GateArrearsDenial:    false,
				PresetLabel:          "CUSTOM",
			}, nil
		}
		return nil, err
	}
	if err := json.Unmarshal(cats, &fs.AllowedFeeCategories); err != nil {
		return nil, err
	}
	return &fs, nil
}

func (s *Service) UpdateFinanceSettings(ctx context.Context, tenantID string, fs FinanceSettings) error {
	q := s.q(ctx)
	cats, _ := json.Marshal(fs.AllowedFeeCategories)
	_, err := q.Exec(
		`INSERT INTO school_finance_settings (tenant_id, tuition_invoicing, optional_services,
			capitation_tracking, allowed_fee_categories, arrears_reminders, report_withholding,
			gate_arrears_denial, preset_label)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		 ON CONFLICT (tenant_id) DO UPDATE SET
			tuition_invoicing = EXCLUDED.tuition_invoicing,
			optional_services = EXCLUDED.optional_services,
			capitation_tracking = EXCLUDED.capitation_tracking,
			allowed_fee_categories = EXCLUDED.allowed_fee_categories,
			arrears_reminders = EXCLUDED.arrears_reminders,
			report_withholding = EXCLUDED.report_withholding,
			gate_arrears_denial = EXCLUDED.gate_arrears_denial,
			preset_label = EXCLUDED.preset_label,
			updated_at = CURRENT_TIMESTAMP`,
		tenantID, fs.TuitionInvoicing, fs.OptionalServices, fs.CapitationTracking,
		string(cats), fs.ArrearsReminders, fs.ReportWithholding, fs.GateArrearsDenial, fs.PresetLabel,
	)
	return err
}

// Handler

type Handler struct {
	service *Service
}

func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

func (h *Handler) GetSchool(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	school, err := h.service.GetSchool(c.Request.Context(), tenantID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": "SCHOOL_NOT_FOUND", "message": "School not found"})
		return
	}
	c.JSON(http.StatusOK, school)
}

// maxBrandingDataURLLen caps the stored logo, stamp and signature images. The
// school form reads files under 512 KB; base64 adds about a third, so 700,000
// characters leaves room for that while blocking very large payloads.
const maxBrandingDataURLLen = 700000

// validHexColor accepts only #RRGGBB. Named colours and short forms are
// rejected so the stored value is always safe to put in CSS and the manifest.
func validHexColor(value string) bool {
	if len(value) != 7 || value[0] != '#' {
		return false
	}
	for i := 1; i < len(value); i++ {
		c := value[i]
		if (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') {
			continue
		}
		return false
	}
	return true
}

func hexChannel(value byte) float64 {
	switch {
	case value >= '0' && value <= '9':
		return float64(value - '0')
	case value >= 'a' && value <= 'f':
		return float64(value-'a') + 10
	case value >= 'A' && value <= 'F':
		return float64(value-'A') + 10
	}
	return 0
}

// relativeLuminance follows WCAG 2.1 for an sRGB hex colour.
func relativeLuminance(hex string) float64 {
	parse := func(offset int) float64 {
		v := hexChannel(hex[offset])*16 + hexChannel(hex[offset+1])
		s := v / 255
		if s <= 0.03928 {
			return s / 12.92
		}
		return math.Pow((s+0.055)/1.055, 2.4)
	}
	return 0.2126*parse(1) + 0.7152*parse(3) + 0.0722*parse(5)
}

// contrastWithWhite returns the WCAG contrast ratio between a hex colour and
// white. A pale brand colour fails here because white button text becomes
// unreadable.
func contrastWithWhite(hex string) float64 {
	return 1.05 / (relativeLuminance(hex) + 0.05)
}

func validateBrandingUpdates(updates map[string]interface{}) []validation.FieldError {
	var errs []validation.FieldError
	if raw, ok := updates["primary_color"]; ok && raw != nil {
		text, isString := raw.(string)
		if !isString || !validHexColor(text) {
			errs = append(errs, validation.FieldError{
				Field: "primary_color", Code: "INVALID_VALUE",
				Message: "primary_color must be a six-digit hex colour such as #16283A",
			})
		} else if contrastWithWhite(text) < 4.5 {
			errs = append(errs, validation.FieldError{
				Field: "primary_color", Code: "TOO_LIGHT",
				Message: "Choose a darker primary colour: it needs at least 4.5:1 contrast with white so buttons and links stay readable.",
			})
		}
	}
	for _, field := range []string{"logo_ref", "favicon_ref", "stamp_ref", "head_signature_ref"} {
		value, ok := updates[field]
		if !ok || value == nil {
			continue
		}
		text, ok := value.(string)
		if !ok {
			errs = append(errs, validation.FieldError{Field: field, Code: "INVALID_VALUE", Message: "must be an image reference or data URL"})
			continue
		}
		if strings.HasPrefix(text, "data:") && !strings.HasPrefix(text, "data:image/") {
			errs = append(errs, validation.FieldError{Field: field, Code: "INVALID_VALUE", Message: "must be an image data URL"})
			continue
		}
		if len(text) > maxBrandingDataURLLen {
			errs = append(errs, validation.FieldError{Field: field, Code: "TOO_LARGE", Message: "image must be 512 KB or smaller"})
		}
	}
	return errs
}

func (h *Handler) UpdateSchool(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var updates map[string]interface{}
	if errs := validation.BindJSON(c, &updates); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	// Status and plan are platform-admin controls. A school must not be able to
	// unpause itself or change its own tier through the school profile form.
	for _, field := range []string{"status", "license_tier", "subdomain", "is_demo"} {
		if _, ok := updates[field]; ok {
			c.JSON(http.StatusForbidden, gin.H{
				"code":    "ADMIN_ONLY_FIELD",
				"message": "Only a platform administrator can change a school's status, plan or address.",
			})
			return
		}
	}
	if errs := validateBrandingUpdates(updates); len(errs) > 0 {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	school, err := h.service.UpdateSchool(c.Request.Context(), tenantID, updates)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to update school"})
		return
	}
	c.JSON(http.StatusOK, school)
}

func (h *Handler) ListPaymentChannels(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	channels, err := h.service.ListPaymentChannels(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(channels))
}

func (h *Handler) CreatePaymentChannel(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var ch PaymentChannel
	if errs := validation.BindJSON(c, &ch); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	created, err := h.service.CreatePaymentChannel(c.Request.Context(), tenantID, ch)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

func (h *Handler) RotateChannelToken(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	channelID := c.Param("id")
	newToken, err := h.service.RotateChannelToken(c.Request.Context(), tenantID, channelID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"channel_token": newToken, "message": "Token rotated; old token invalidated"})
}

func (h *Handler) GetFinanceSettings(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	fs, err := h.service.GetFinanceSettings(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, fs)
}

func (h *Handler) UpdateFinanceSettings(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var fs FinanceSettings
	if errs := validation.BindJSON(c, &fs); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if err := h.service.UpdateFinanceSettings(c.Request.Context(), tenantID, fs); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": "UPDATED", "message": "Finance settings updated"})
}

var _ = strconv.Itoa
