package school

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// customizationsKey is the school_settings row that holds the office
// customisation document (attendance defaults, report layout, role matrix).
const customizationsKey = "customizations"

// ErrCustomizationsConflict means another admin saved the document after the
// caller loaded it. The caller must reload and merge before saving again.
var ErrCustomizationsConflict = errors.New("customizations were changed by another user")

// GetSchoolCustomizations returns the saved document, or an empty version 0
// document when the school has never saved one; the SPA merges its defaults
// over the answer.
func (s *Service) GetSchoolCustomizations(ctx context.Context, tenantID string) (json.RawMessage, error) {
	var raw []byte
	err := s.q(ctx).QueryRow(
		`SELECT (setting_value || jsonb_build_object('updated_at', updated_at, 'version', version))::text
		   FROM school_settings WHERE tenant_id = $1 AND setting_key = $2`,
		tenantID, customizationsKey).Scan(&raw)
	if err == sql.ErrNoRows {
		return json.RawMessage(`{"version":0}`), nil
	}
	if err != nil {
		return nil, err
	}
	return json.RawMessage(raw), nil
}

// SaveSchoolCustomizations replaces the document and bumps its version. When
// expectedVersion is set, a save from a stale screen is refused instead of
// overwriting the newer document.
func (s *Service) SaveSchoolCustomizations(ctx context.Context, tenantID, userID string, body []byte, expectedVersion *int) (json.RawMessage, error) {
	var raw []byte
	var err error
	if expectedVersion != nil {
		err = s.q(ctx).QueryRow(
			`INSERT INTO school_settings (tenant_id, setting_key, setting_value, updated_by)
			 VALUES ($1, $2, $3::jsonb, NULLIF($4, '')::uuid)
			 ON CONFLICT (tenant_id, setting_key) DO UPDATE SET
			   setting_value = EXCLUDED.setting_value,
			   version = school_settings.version + 1,
			   updated_by = EXCLUDED.updated_by,
			   updated_at = now()
			 WHERE school_settings.version = $5
			 RETURNING (setting_value || jsonb_build_object('updated_at', updated_at, 'version', version))::text`,
			tenantID, customizationsKey, string(body), userID, *expectedVersion).Scan(&raw)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrCustomizationsConflict
		}
	} else {
		err = s.q(ctx).QueryRow(
			`INSERT INTO school_settings (tenant_id, setting_key, setting_value, updated_by)
			 VALUES ($1, $2, $3::jsonb, NULLIF($4, '')::uuid)
			 ON CONFLICT (tenant_id, setting_key) DO UPDATE SET
			   setting_value = EXCLUDED.setting_value,
			   version = school_settings.version + 1,
			   updated_by = EXCLUDED.updated_by,
			   updated_at = now()
			 RETURNING (setting_value || jsonb_build_object('updated_at', updated_at, 'version', version))::text`,
			tenantID, customizationsKey, string(body), userID).Scan(&raw)
	}
	if err != nil {
		return nil, err
	}
	return json.RawMessage(raw), nil
}

func (h *Handler) GetSchoolCustomizations(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	raw, err := h.service.GetSchoolCustomizations(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.Data(http.StatusOK, "application/json; charset=utf-8", raw)
}

func (h *Handler) UpdateSchoolCustomizations(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var body json.RawMessage
	if errs := validation.BindJSON(c, &body); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	var probe map[string]any
	if err := json.Unmarshal(body, &probe); err != nil || probe == nil {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "body", Code: "INVALID", Message: "the customisations document must be a JSON object"},
		})
		return
	}
	var expectedVersion *int
	if rawVersion, ok := probe["version"]; ok {
		if n, ok := rawVersion.(float64); ok && n >= 0 && n == float64(int(n)) {
			v := int(n)
			expectedVersion = &v
		}
	}
	raw, err := h.service.SaveSchoolCustomizations(c.Request.Context(), tenantID, c.GetString("user_id"), body, expectedVersion)
	if errors.Is(err, ErrCustomizationsConflict) {
		validation.JSONError(c, "CUSTOMIZATIONS_CONFLICT",
			"Another admin saved changes to these settings after you opened the page. Reload the page, check the new values, and save again.",
			http.StatusConflict, nil)
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.Data(http.StatusOK, "application/json; charset=utf-8", raw)
}

// UpdatePaymentChannel changes the status or the default flag of one channel.
// Marking a channel default clears the flag on the others in the same call.
func (s *Service) UpdatePaymentChannel(ctx context.Context, tenantID, channelID string, isDefault *bool, status *string) (*PaymentChannel, error) {
	q := s.q(ctx)
	if isDefault != nil && *isDefault {
		if _, err := q.Exec(
			`UPDATE school_payment_channels SET is_default = (channel_id = $2) WHERE tenant_id = $1`,
			tenantID, channelID); err != nil {
			return nil, err
		}
	}
	row := q.QueryRow(
		`UPDATE school_payment_channels
		    SET is_default = COALESCE($3, is_default),
		        status = COALESCE(NULLIF($4, ''), status)
		  WHERE tenant_id = $1 AND channel_id = $2
		 RETURNING channel_id, tenant_id, channel_type, shortcode_or_account, label,
		           environment, is_default, status, reference_format,
		           routed_fee_categories, channel_token, c2b_registered, created_at`,
		tenantID, channelID, isDefault, status)
	return scanPaymentChannel(row)
}

// DeletePaymentChannel removes one channel. It returns sql.ErrNoRows when the
// id does not belong to the tenant, so the handler can answer 404.
func (s *Service) DeletePaymentChannel(ctx context.Context, tenantID, channelID string) error {
	result, err := s.q(ctx).Exec(
		`DELETE FROM school_payment_channels WHERE tenant_id = $1 AND channel_id = $2`,
		tenantID, channelID)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func scanPaymentChannel(row *sql.Row) (*PaymentChannel, error) {
	var c PaymentChannel
	var cats pq.StringArray
	var token sql.NullString
	if err := row.Scan(
		&c.ChannelID, &c.TenantID, &c.ChannelType, &c.ShortcodeOrAccount,
		&c.Label, &c.Environment, &c.IsDefault, &c.Status, &c.ReferenceFormat,
		&cats, &token, &c.C2BRegistered, &c.CreatedAt,
	); err != nil {
		return nil, err
	}
	c.RoutedFeeCategories = cats
	c.ChannelTokenConfigured = token.Valid && token.String != ""
	return &c, nil
}

func (h *Handler) UpdatePaymentChannel(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var req struct {
		IsDefault *bool  `json:"is_default"`
		Status    string `json:"status"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	status := req.Status
	if status != "" {
		status = normalizeChannelStatus(status)
		if status == "" {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "status", Code: "INVALID", Message: "'status' must be ACTIVE or INACTIVE"},
			})
			return
		}
	}
	channel, err := h.service.UpdatePaymentChannel(c.Request.Context(), tenantID, c.Param("id"), req.IsDefault, &status)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Payment channel not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, channel)
}

func (h *Handler) DeletePaymentChannel(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	err := h.service.DeletePaymentChannel(c.Request.Context(), tenantID, c.Param("id"))
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Payment channel not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"channel_id": c.Param("id"), "deleted": true})
}

func normalizeChannelStatus(in string) string {
	out := ""
	for _, r := range in {
		if r == ' ' || r == '\t' {
			continue
		}
		if r >= 'a' && r <= 'z' {
			r = r - 'a' + 'A'
		}
		out += string(r)
	}
	if out == "ACTIVE" || out == "INACTIVE" {
		return out
	}
	return ""
}
