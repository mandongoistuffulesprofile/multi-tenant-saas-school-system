// Package sync implements the teacher device sync protocol.
//
// A device that worked offline pushes a batch of captured items; the server
// applies them idempotently, records a conflict whenever the server copy has
// moved on since the device captured its version, and never overwrites one
// side silently.
package sync

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/grading"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type Service struct{}

func NewService() *Service {
	return &Service{}
}

type Handler struct {
	service *Service
}

func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

// Entity types the sync protocol understands.
const (
	EntityAssessmentResult = "ASSESSMENT_RESULT"
	EntityAttendanceMark   = "ATTENDANCE_MARK"
)

// SyncItem is one captured change queued on the device.
type SyncItem struct {
	EntityType    string         `json:"entity_type" binding:"required"`
	EntityID      string         `json:"entity_id"`
	ClientUUID    string         `json:"client_uuid"`
	ClientVersion int            `json:"client_version"`
	Payload       map[string]any `json:"payload" binding:"required"`
}

// Push applies a batch of captured items.
func (h *Handler) Push(c *gin.Context) {
	var req struct {
		DeviceID string     `json:"device_id" binding:"required"`
		SyncType string     `json:"sync_type"`
		Items    []SyncItem `json:"items" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}

	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	// Enforce tenant status
	// A failed read must not pass for "active": that is the one answer this check
	// exists to withhold.
	var tenantStatus string
	if err := tx.QueryRow(`SELECT status FROM schools WHERE tenant_id = $1`, tenantID).Scan(&tenantStatus); err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			validation.DBError(c, err)
			return
		}
	} else if strings.ToUpper(tenantStatus) == "SUSPENDED" {
		c.JSON(http.StatusForbidden, gin.H{"code": "TENANT_SUSPENDED", "message": "Tenant is suspended"})
		return
	}

	// Enforce device status if devices table exists
	if req.DeviceID != "" {
		var devRevoked *time.Time
		var devTenant string
		err := tx.QueryRow(`SELECT tenant_id, revoked_at FROM devices WHERE device_id = $1`, req.DeviceID).Scan(&devTenant, &devRevoked)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			// Skipping a failed lookup would let a revoked or foreign device through.
			validation.DBError(c, err)
			return
		}
		if err == nil {
			if devRevoked != nil {
				c.JSON(http.StatusForbidden, gin.H{"code": "DEVICE_REVOKED", "message": "Device has been revoked"})
				return
			}
			if devTenant != "" && devTenant != tenantID {
				c.JSON(http.StatusForbidden, gin.H{"code": "DEVICE_TENANT_MISMATCH", "message": "Device does not belong to this tenant"})
				return
			}
			if _, err := tx.Exec(`UPDATE devices SET last_seen_at = now() WHERE device_id = $1`, req.DeviceID); err != nil {
				validation.DBError(c, err)
				return
			}
		}
	}

	var syncID string
	err := tx.QueryRow(
		`INSERT INTO sync_log (tenant_id, device_id, sync_type, items_sent, status)
		 VALUES ($1, $2, $3, $4, 'IN_PROGRESS') RETURNING sync_id`,
		tenantID, req.DeviceID, defaultString(strings.ToUpper(req.SyncType), "PUSH"), len(req.Items),
	).Scan(&syncID)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	applied := 0
	conflicts := 0
	failed := 0
	results := make([]gin.H, 0, len(req.Items))

	for _, item := range req.Items {
		result, status, err := h.applyItem(tx, tenantID, userID, item)
		if err != nil {
			failed++
			results = append(results, gin.H{
				"entity_type": item.EntityType,
				"client_uuid": item.ClientUUID,
				"status":      "FAILED",
				"error":       err.Error(),
			})
			continue
		}
		switch status {
		case "APPLIED":
			applied++
		case "CONFLICT":
			conflicts++
		}
		results = append(results, result)
	}

	if _, err := tx.Exec(
		`UPDATE sync_log SET items_sent = $1, conflicts = $2, status = $3, completed_at = now()
		 WHERE sync_id = $4`, applied, conflicts, statusFor(failed), syncID); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"sync_id":   syncID,
		"applied":   applied,
		"conflicts": conflicts,
		"failed":    failed,
		"results":   results,
	})
}

// tenantRefExists reports whether one row in a tenant-scoped table matches the
// id. The query is fixed text chosen by the caller, never built from payload
// data, so table and column names cannot be injected.
func tenantRefExists(tx *sqlx.Tx, query, tenantID, id string) (bool, error) {
	var exists bool
	if err := tx.QueryRow(query, tenantID, id).Scan(&exists); err != nil {
		return false, err
	}
	return exists, nil
}

// globalRefExists is tenantRefExists for a global reference table (no
// tenant_id), such as sub_strands.
func globalRefExists(tx *sqlx.Tx, query, id string) (bool, error) {
	var exists bool
	if err := tx.QueryRow(query, id).Scan(&exists); err != nil {
		return false, err
	}
	return exists, nil
}

func (h *Handler) applyItem(tx *sqlx.Tx, tenantID, userID string, item SyncItem) (gin.H, string, error) {
	switch strings.ToUpper(item.EntityType) {
	case EntityAssessmentResult:
		return h.applyAssessmentResult(tx, tenantID, userID, item)
	case EntityAttendanceMark:
		return h.applyAttendanceMark(tx, tenantID, userID, item)
	default:
		return gin.H{"entity_type": item.EntityType, "status": "FAILED"},
			"FAILED", &syncError{"unsupported entity type " + item.EntityType}
	}
}

func (h *Handler) applyAssessmentResult(tx *sqlx.Tx, tenantID, userID string, item SyncItem) (gin.H, string, error) {
	eventID, _ := item.Payload["event_id"].(string)
	learnerID, _ := item.Payload["learner_id"].(string)
	if eventID == "" || learnerID == "" {
		return gin.H{}, "FAILED", &syncError{"event_id and learner_id are required"}
	}
	subStrand, _ := item.Payload["sub_strand_id"].(string)
	levelCode, _ := item.Payload["level_code"].(string)
	if levelCode == "" {
		return gin.H{}, "FAILED", &syncError{"level_code is required"}
	}
	levelCode = grading.NormalizeCode(levelCode)
	if !grading.IsKnownLevel(levelCode) {
		return gin.H{}, "FAILED", &syncError{"level_code must be EE/ME/AE/BE or EE1-BE2"}
	}
	remarks, _ := item.Payload["remarks"].(string)
	deviceID, _ := item.Payload["device_id"].(string)
	clientTS, _ := item.Payload["client_ts"].(string)
	teacherID, _ := item.Payload["teacher_id"].(string)
	if teacherID == "" {
		teacherID = userID
	}
	points := numberOf(item.Payload["points"])
	if p, ok := grading.PointsFor(levelCode); ok {
		points = float64(p)
	}
	rawScore := numberOf(item.Payload["raw_score"])
	maxScore := numberOf(item.Payload["max_score"])

	// The device supplies the parent ids. Check them against this tenant before
	// the write: without this, a device could attach a result to another
	// school's event, learner or teacher, and the insert would still succeed.
	if ok, err := tenantRefExists(tx,
		`SELECT EXISTS (SELECT 1 FROM assessment_events WHERE tenant_id = $1 AND event_id = $2)`,
		tenantID, eventID); err != nil {
		return gin.H{}, "FAILED", err
	} else if !ok {
		return gin.H{}, "FAILED", &syncError{"event_id does not belong to this tenant"}
	}
	if ok, err := tenantRefExists(tx,
		`SELECT EXISTS (SELECT 1 FROM learners WHERE tenant_id = $1 AND learner_id = $2)`,
		tenantID, learnerID); err != nil {
		return gin.H{}, "FAILED", err
	} else if !ok {
		return gin.H{}, "FAILED", &syncError{"learner_id does not belong to this tenant"}
	}
	if teacherID != "" {
		if ok, err := tenantRefExists(tx,
			`SELECT EXISTS (SELECT 1 FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2)`,
			tenantID, teacherID); err != nil {
			return gin.H{}, "FAILED", err
		} else if !ok {
			return gin.H{}, "FAILED", &syncError{"teacher_id does not belong to this tenant"}
		}
	}
	if subStrand != "" {
		if ok, err := globalRefExists(tx,
			`SELECT EXISTS (SELECT 1 FROM sub_strands WHERE sub_strand_id = $1)`,
			subStrand); err != nil {
			return gin.H{}, "FAILED", err
		} else if !ok {
			return gin.H{}, "FAILED", &syncError{"sub_strand_id does not exist"}
		}
	}

	// Conflict detection: if the stored row is newer than the version the
	// device captured, keep both and raise a conflict instead of overwriting.
	var serverVersion int
	var serverValues []byte
	err := tx.QueryRow(
		`SELECT version, COALESCE(level_code,'') || '|' || COALESCE(remarks,'')
		 FROM assessment_results
		 WHERE tenant_id = $1 AND event_id = $2 AND learner_id = $3
		   AND COALESCE(sub_strand_id, '00000000-0000-0000-0000-000000000000'::uuid)
		     = COALESCE($4::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`,
		tenantID, eventID, learnerID, nullableString(subStrand)).Scan(&serverVersion, &serverValues)
	if err != nil && err != sql.ErrNoRows {
		return gin.H{}, "FAILED", err
	}
	if err == nil && item.ClientVersion > 0 && serverVersion > item.ClientVersion {
		conflictID, cErr := h.recordConflict(tx, tenantID, "ASSESSMENT_RESULT", eventID+"|"+learnerID+"|"+subStrand,
			item.ClientVersion, serverVersion, item.Payload, string(serverValues))
		if cErr != nil {
			return gin.H{}, "FAILED", cErr
		}
		return gin.H{
			"entity_type": item.EntityType,
			"client_uuid": item.ClientUUID,
			"status":      "CONFLICT",
			"conflict_id": conflictID,
		}, "CONFLICT", nil
	}

	var resultID string
	err = tx.QueryRow(
		`INSERT INTO assessment_results
		 (tenant_id, event_id, learner_id, sub_strand_id, level_code, points, raw_score, max_score,
		  remarks, teacher_id, client_uuid, version, state, device_id, client_ts)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'DRAFT', $13, $14)
		 ON CONFLICT (tenant_id, client_uuid) WHERE client_uuid IS NOT NULL
		 DO UPDATE SET level_code = EXCLUDED.level_code, points = EXCLUDED.points,
		   raw_score = EXCLUDED.raw_score, max_score = EXCLUDED.max_score,
		   remarks = EXCLUDED.remarks, version = assessment_results.version + 1, server_ts = now()
		 RETURNING result_id`,
		tenantID, eventID, learnerID, nullableString(subStrand), nullableString(levelCode),
		nullableNumber(points), nullableNumber(rawScore), nullableNumber(maxScore),
		nullableString(remarks), nullableString(teacherID), nullableString(item.ClientUUID),
		item.ClientVersion, nullableString(deviceID), nullableString(clientTS),
	).Scan(&resultID)
	if err != nil {
		return gin.H{}, "FAILED", err
	}

	return gin.H{
		"entity_type": item.EntityType,
		"client_uuid": item.ClientUUID,
		"status":      "APPLIED",
		"result_id":   resultID,
	}, "APPLIED", nil
}

func (h *Handler) applyAttendanceMark(tx *sqlx.Tx, tenantID, userID string, item SyncItem) (gin.H, string, error) {
	registerID, _ := item.Payload["register_id"].(string)
	learnerID, _ := item.Payload["learner_id"].(string)
	status, _ := item.Payload["status"].(string)
	if registerID == "" || learnerID == "" || status == "" {
		return gin.H{}, "FAILED", &syncError{"register_id, learner_id and status are required"}
	}
	notes, _ := item.Payload["notes"].(string)
	deviceID, _ := item.Payload["device_id"].(string)
	clientTS, _ := item.Payload["client_ts"].(string)

	// Same rule as assessment results: the register and the learner must belong
	// to this school, or a device could mark attendance in another tenant.
	if ok, err := tenantRefExists(tx,
		`SELECT EXISTS (SELECT 1 FROM attendance_registers WHERE tenant_id = $1 AND register_id = $2)`,
		tenantID, registerID); err != nil {
		return gin.H{}, "FAILED", err
	} else if !ok {
		return gin.H{}, "FAILED", &syncError{"register_id does not belong to this tenant"}
	}
	if ok, err := tenantRefExists(tx,
		`SELECT EXISTS (SELECT 1 FROM learners WHERE tenant_id = $1 AND learner_id = $2)`,
		tenantID, learnerID); err != nil {
		return gin.H{}, "FAILED", err
	} else if !ok {
		return gin.H{}, "FAILED", &syncError{"learner_id does not belong to this tenant"}
	}

	// Conflict detection by client_uuid when both sides have versions.
	// Version column may be absent on older schemas; degrade gracefully.
	var serverVersion int
	var serverValues string
	versioned := true
	err := tx.QueryRow(
		`SELECT COALESCE(version, 1), COALESCE(status,'') || '|' || COALESCE(notes,'')
		   FROM attendance_marks
		  WHERE tenant_id = $1 AND client_uuid = $2`,
		tenantID, item.ClientUUID).Scan(&serverVersion, &serverValues)
	if err != nil && err != sql.ErrNoRows {
		if strings.Contains(strings.ToLower(err.Error()), "version") {
			versioned = false
			err = nil
		} else {
			return gin.H{}, "FAILED", err
		}
	}
	if versioned && err == nil && item.ClientVersion > 0 && serverVersion > item.ClientVersion {
		conflictID, cErr := h.recordConflict(tx, tenantID, "ATTENDANCE_MARK", registerID+"|"+learnerID,
			item.ClientVersion, serverVersion, item.Payload, serverValues)
		if cErr != nil {
			return gin.H{}, "FAILED", cErr
		}
		return gin.H{
			"entity_type": item.EntityType,
			"client_uuid": item.ClientUUID,
			"status":      "CONFLICT",
			"conflict_id": conflictID,
		}, "CONFLICT", nil
	}

	var markID string
	if versioned {
		err = tx.QueryRow(
			`INSERT INTO attendance_marks
			 (tenant_id, register_id, learner_id, status, marked_by, notes, client_uuid, device_id, client_ts, version)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1)
			 ON CONFLICT (tenant_id, client_uuid) WHERE client_uuid IS NOT NULL
			 DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, updated_at = now(), version = COALESCE(attendance_marks.version, 1) + 1
			 RETURNING mark_id`,
			tenantID, registerID, learnerID, strings.ToUpper(status), nullableString(userID),
			nullableString(notes), nullableString(item.ClientUUID), nullableString(deviceID), nullableString(clientTS),
		).Scan(&markID)
	} else {
		err = tx.QueryRow(
			`INSERT INTO attendance_marks
			 (tenant_id, register_id, learner_id, status, marked_by, notes, client_uuid, device_id, client_ts)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			 ON CONFLICT (tenant_id, client_uuid) WHERE client_uuid IS NOT NULL
			 DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, updated_at = now()
			 RETURNING mark_id`,
			tenantID, registerID, learnerID, strings.ToUpper(status), nullableString(userID),
			nullableString(notes), nullableString(item.ClientUUID), nullableString(deviceID), nullableString(clientTS),
		).Scan(&markID)
	}
	if err != nil {
		return gin.H{}, "FAILED", err
	}

	return gin.H{
		"entity_type": item.EntityType,
		"client_uuid": item.ClientUUID,
		"status":      "APPLIED",
		"mark_id":     markID,
	}, "APPLIED", nil
}

// Pull returns records changed since a timestamp so a device can catch up.
func (h *Handler) Pull(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	since := c.Query("since")
	entityType := strings.ToUpper(c.Query("entity_type"))

	type change struct {
		EntityType string         `json:"entity_type"`
		EntityID   string         `json:"entity_id"`
		Version    int            `json:"version"`
		Values     map[string]any `json:"values"`
		ChangedAt  string         `json:"changed_at"`
	}
	changes := make([]change, 0)

	if entityType == "" || entityType == EntityAssessmentResult {
		query := `SELECT result_id, event_id, learner_id, COALESCE(sub_strand_id::text, ''),
			COALESCE(level_code,''), COALESCE(points,0), COALESCE(raw_score,0), COALESCE(max_score,0),
			COALESCE(remarks,''), state, version, server_ts
			FROM assessment_results WHERE tenant_id = $1`
		args := []interface{}{tenantID}
		if since != "" {
			query += " AND server_ts > $2::timestamptz"
			args = append(args, since)
		}
		query += " ORDER BY server_ts LIMIT 500"
		rows, err := tx.Query(query, args...)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		for rows.Next() {
			var id, eventID, learnerID, subStrand, levelCode, remarks, state, changedAt string
			var points, rawScore, maxScore float64
			var version int
			if err := rows.Scan(&id, &eventID, &learnerID, &subStrand, &levelCode, &points,
				&rawScore, &maxScore, &remarks, &state, &version, &changedAt); err != nil {
				_ = rows.Close()
				validation.DBError(c, err)
				return
			}
			changes = append(changes, change{
				EntityType: EntityAssessmentResult,
				EntityID:   id,
				Version:    version,
				Values: map[string]any{
					"event_id":      eventID,
					"learner_id":    learnerID,
					"sub_strand_id": subStrand,
					"level_code":    levelCode,
					"points":        points,
					"raw_score":     rawScore,
					"max_score":     maxScore,
					"remarks":       remarks,
					"state":         state,
				},
				ChangedAt: changedAt,
			})
		}
		_ = rows.Close()
	}

	if entityType == "" || entityType == EntityAttendanceMark {
		query := `SELECT mark_id, register_id, learner_id, status, COALESCE(notes,''), updated_at
			FROM attendance_marks WHERE tenant_id = $1`
		args := []interface{}{tenantID}
		if since != "" {
			query += " AND updated_at > $2::timestamptz"
			args = append(args, since)
		}
		query += " ORDER BY updated_at LIMIT 500"
		rows, err := tx.Query(query, args...)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		for rows.Next() {
			var id, registerID, learnerID, status, notes, changedAt string
			if err := rows.Scan(&id, &registerID, &learnerID, &status, &notes, &changedAt); err != nil {
				_ = rows.Close()
				validation.DBError(c, err)
				return
			}
			changes = append(changes, change{
				EntityType: EntityAttendanceMark,
				EntityID:   id,
				Values: map[string]any{
					"register_id": registerID,
					"learner_id":  learnerID,
					"status":      status,
					"notes":       notes,
				},
				ChangedAt: changedAt,
			})
		}
		rows.Close()
	}

	c.JSON(http.StatusOK, gin.H{"changes": changes, "count": len(changes)})
}

// ListConflicts returns unresolved conflicts.
func (h *Handler) ListConflicts(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	includeResolved := c.Query("include_resolved") == "true"

	query := `SELECT conflict_id, entity_type, entity_id, client_version, server_version,
		client_values, server_values, resolved, created_at
		FROM sync_conflicts WHERE tenant_id = $1`
	args := []interface{}{tenantID}
	if !includeResolved {
		query += " AND resolved = false"
	}
	query += " ORDER BY created_at DESC"

	rows, err := tx.Query(query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type conflict struct {
		ConflictID    string         `json:"conflict_id"`
		EntityType    string         `json:"entity_type"`
		EntityID      string         `json:"entity_id"`
		ClientVersion int            `json:"client_version"`
		ServerVersion int            `json:"server_version"`
		ClientValues  map[string]any `json:"client_values"`
		ServerValues  map[string]any `json:"server_values"`
		Resolved      bool           `json:"resolved"`
		CreatedAt     string         `json:"created_at"`
	}
	items := make([]conflict, 0)
	for rows.Next() {
		var cf conflict
		var clientRaw, serverRaw []byte
		if err := rows.Scan(&cf.ConflictID, &cf.EntityType, &cf.EntityID, &cf.ClientVersion,
			&cf.ServerVersion, &clientRaw, &serverRaw, &cf.Resolved, &cf.CreatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		cf.ClientValues = map[string]any{}
		cf.ServerValues = map[string]any{}
		_ = json.Unmarshal(clientRaw, &cf.ClientValues)
		_ = json.Unmarshal(serverRaw, &cf.ServerValues)
		items = append(items, cf)
	}
	c.JSON(http.StatusOK, validation.List(items))
}

// ResolveConflict applies a manual resolution. The device sends the values it
// wants to keep; the server records them and marks the conflict resolved.
func (h *Handler) ResolveConflict(c *gin.Context) {
	conflictID := c.Param("id")
	var req struct {
		Resolution string         `json:"resolution" binding:"required"`
		Values     map[string]any `json:"values"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	resolution := strings.ToUpper(strings.TrimSpace(req.Resolution))
	if resolution != "KEEP_MINE" && resolution != "KEEP_THEIRS" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "resolution", Code: "INVALID_VALUE", Message: "'resolution' must be KEEP_MINE or KEEP_THEIRS"},
		})
		return
	}

	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}

	var entityType, entityID string
	var clientValues, serverValues []byte
	var resolved bool
	err := tx.QueryRow(
		`SELECT entity_type, entity_id, client_values, server_values, resolved
		 FROM sync_conflicts WHERE conflict_id = $1 AND tenant_id = $2`,
		conflictID, tenantID).Scan(&entityType, &entityID, &clientValues, &serverValues, &resolved)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Conflict not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if resolved {
		validation.Conflict(c, "Conflict is already resolved")
		return
	}

	chosen := map[string]any{}
	if resolution == "KEEP_MINE" {
		_ = json.Unmarshal(clientValues, &chosen)
	} else {
		_ = json.Unmarshal(serverValues, &chosen)
	}
	for k, v := range req.Values {
		chosen[k] = v
	}
	raw, _ := json.Marshal(chosen)

	_, err = tx.Exec(
		`UPDATE sync_conflicts SET resolved = true, resolution_values = $1::jsonb, resolved_by = $2, resolved_at = now()
		 WHERE conflict_id = $3 AND tenant_id = $4`, string(raw), nullableString(userID), conflictID, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{"conflict_id": conflictID, "resolution": resolution, "values": chosen})
}

func (h *Handler) recordConflict(tx *sqlx.Tx, tenantID, entityType, entityID string, clientVersion, serverVersion int, clientValues map[string]any, serverSummary string) (string, error) {
	clientRaw, _ := json.Marshal(clientValues)
	serverRaw, _ := json.Marshal(map[string]any{"summary": serverSummary})

	var conflictID string
	err := tx.QueryRow(
		`INSERT INTO sync_conflicts (tenant_id, entity_type, entity_id, client_version, server_version, client_values, server_values)
		 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb) RETURNING conflict_id`,
		tenantID, entityType, entityID, clientVersion, serverVersion, string(clientRaw), string(serverRaw)).Scan(&conflictID)
	if err != nil {
		return "", err
	}
	return conflictID, nil
}

// ---------- helpers ----------

type syncError struct{ msg string }

func (e *syncError) Error() string { return e.msg }

func nullableString(s string) interface{} {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return s
}

func nullableNumber(f float64) interface{} {
	if f == 0 {
		return nil
	}
	return f
}

func numberOf(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case int:
		return float64(n)
	case json.Number:
		f, _ := n.Float64()
		return f
	}
	return 0
}

func defaultString(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

func statusFor(failed int) string {
	if failed > 0 {
		return "PARTIAL"
	}
	return "COMPLETED"
}

// DeviceEnrollment represents a device enrolled to a tenant/user
type DeviceEnrollment struct {
	DeviceID    string     `json:"device_id"`
	TenantID    string     `json:"tenant_id"`
	UserID      string     `json:"user_id"`
	Label       string     `json:"label"`
	Fingerprint string     `json:"fingerprint"`
	RevokedAt   *time.Time `json:"revoked_at,omitempty"`
	LastSeenAt  *time.Time `json:"last_seen_at,omitempty"`
	CreatedAt   time.Time  `json:"created_at"`
}

// EnrollDevice enrolls a new device for offline access
func (h *Handler) EnrollDevice(c *gin.Context) {
	var req struct {
		Label       string `json:"label"`
		Fingerprint string `json:"fingerprint" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}

	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	// A failed read must not pass for "active": that is the one answer this check
	// exists to withhold.
	var tenantStatus string
	if err := tx.QueryRow(`SELECT status FROM schools WHERE tenant_id = $1`, tenantID).Scan(&tenantStatus); err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			validation.DBError(c, err)
			return
		}
	} else if strings.ToUpper(tenantStatus) == "SUSPENDED" {
		c.JSON(http.StatusForbidden, gin.H{"code": "TENANT_SUSPENDED", "message": "Tenant is suspended"})
		return
	}

	var deviceID string
	err := tx.QueryRow(
		`INSERT INTO devices (user_id, tenant_id, fingerprint, label)
		 VALUES ($1, $2, $3, $4)
		 ON CONFLICT DO NOTHING
		 RETURNING device_id`,
		nullableString(userID), tenantID, req.Fingerprint, nullableString(req.Label),
	).Scan(&deviceID)
	if err != nil {
		// If device exists, return existing
		if err := tx.QueryRow(`SELECT device_id FROM devices WHERE tenant_id = $1 AND fingerprint = $2`, tenantID, req.Fingerprint).Scan(&deviceID); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{"device_id": deviceID, "tenant_id": tenantID})
}

// RevokeDevice revokes a device
func (h *Handler) RevokeDevice(c *gin.Context) {
	deviceID := c.Param("id")
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	res, err := tx.Exec(`UPDATE devices SET revoked_at = now() WHERE device_id = $1 AND tenant_id = $2 AND revoked_at IS NULL`, deviceID, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"code": "NOT_FOUND", "message": "Device not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"device_id": deviceID, "revoked": true})
}

// ListDevices lists enrolled devices
func (h *Handler) ListDevices(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.Query(`SELECT device_id, tenant_id, user_id, label, fingerprint, revoked_at, last_seen_at, created_at FROM devices WHERE tenant_id = $1 ORDER BY created_at DESC`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	var devs []DeviceEnrollment
	for rows.Next() {
		var d DeviceEnrollment
		var uid, label, fp sql.NullString
		if err := rows.Scan(&d.DeviceID, &d.TenantID, &uid, &label, &fp, &d.RevokedAt, &d.LastSeenAt, &d.CreatedAt); err != nil {
			continue
		}
		if uid.Valid {
			d.UserID = uid.String
		}
		if label.Valid {
			d.Label = label.String
		}
		if fp.Valid {
			d.Fingerprint = fp.String
		}
		devs = append(devs, d)
	}
	c.JSON(http.StatusOK, validation.List(devs))
}

// ListSyncLog returns recent sync sessions for admin visibility
func (h *Handler) ListSyncLog(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.Query(`SELECT sync_id, tenant_id, device_id, sync_type, items_sent, conflicts, status, started_at, completed_at FROM sync_log WHERE tenant_id = $1 ORDER BY started_at DESC LIMIT 50`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	type SyncLogEntry struct {
		SyncID      string     `json:"sync_id"`
		TenantID    string     `json:"tenant_id"`
		DeviceID    string     `json:"device_id"`
		SyncType    string     `json:"sync_type"`
		ItemsSent   int        `json:"items_sent"`
		Conflicts   int        `json:"conflicts"`
		Status      string     `json:"status"`
		StartedAt   time.Time  `json:"started_at"`
		CompletedAt *time.Time `json:"completed_at,omitempty"`
	}
	var logs []SyncLogEntry
	for rows.Next() {
		var l SyncLogEntry
		if err := rows.Scan(&l.SyncID, &l.TenantID, &l.DeviceID, &l.SyncType, &l.ItemsSent, &l.Conflicts, &l.Status, &l.StartedAt, &l.CompletedAt); err != nil {
			continue
		}
		logs = append(logs, l)
	}
	c.JSON(http.StatusOK, validation.List(logs))
}
