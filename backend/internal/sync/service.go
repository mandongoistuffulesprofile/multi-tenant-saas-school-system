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
	"fmt"
	"net/http"
	"strconv"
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

// maxPushBatch bounds one push transaction. Clients chunk larger queues.
const maxPushBatch = 500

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
	if len(req.Items) > maxPushBatch {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{{
			Field: "items", Code: "TOO_MANY", Message: fmt.Sprintf("A push batch may contain at most %d items", maxPushBatch),
		}})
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
		// Each item runs inside a savepoint: a constraint error on one item must
		// not abort the transaction and poison the rest of the batch.
		if _, err := tx.Exec("SAVEPOINT sync_item"); err != nil {
			validation.DBError(c, err)
			return
		}
		result, status, err := h.applyItem(tx, tenantID, userID, item)
		if err != nil {
			if _, rbErr := tx.Exec("ROLLBACK TO SAVEPOINT sync_item"); rbErr != nil {
				validation.DBError(c, rbErr)
				return
			}
			_, _ = tx.Exec("RELEASE SAVEPOINT sync_item")
			failed++
			_, isValidation := err.(*syncError)
			results = append(results, gin.H{
				"entity_type": item.EntityType,
				"client_uuid": item.ClientUUID,
				"status":      "FAILED",
				"error":       err.Error(),
				"retryable":   !isValidation,
			})
			continue
		}
		_, _ = tx.Exec("RELEASE SAVEPOINT sync_item")
		switch status {
		case "APPLIED":
			applied++
		case "CONFLICT":
			conflicts++
		}
		results = append(results, result)
	}

	errorMessage := ""
	if failed > 0 {
		errorMessage = fmt.Sprintf("%d item(s) failed", failed)
	}
	if _, err := tx.Exec(
		`UPDATE sync_log SET items_received = $1, conflicts = $2, status = $3, completed_at = now(), error_message = NULLIF($4, '')
		 WHERE sync_id = $5`, len(req.Items), conflicts, statusFor(failed), errorMessage, syncID); err != nil {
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
	deleted := truthy(item.Payload["deleted"])
	levelCode, _ := item.Payload["level_code"].(string)
	remarks, _ := item.Payload["remarks"].(string)
	if !deleted {
		if levelCode == "" {
			return gin.H{}, "FAILED", &syncError{"level_code is required"}
		}
		levelCode = grading.NormalizeCode(levelCode)
		if !grading.IsKnownLevel(levelCode) {
			return gin.H{}, "FAILED", &syncError{"level_code must be EE/ME/AE/BE or EE1-BE2"}
		}
	}
	deviceID, _ := item.Payload["device_id"].(string)
	clientTS, _ := item.Payload["client_ts"].(string)
	teacherID, _ := item.Payload["teacher_id"].(string)
	if teacherID == "" {
		teacherID = userID
	}
	var points any
	if p, ok := grading.PointsFor(levelCode); ok {
		points = float64(p)
	} else {
		points = numberOrNil(item.Payload["points"])
	}
	rawScore := numberOrNil(item.Payload["raw_score"])
	maxScore := numberOrNil(item.Payload["max_score"])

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

	naturalID := eventID + "|" + learnerID + "|" + subStrand
	var existingID, serverLevel, serverRemarks string
	var serverVersion int
	var serverPoints, serverRaw, serverMax sql.NullFloat64
	var serverDeleted sql.NullTime
	err := tx.QueryRow(
		`SELECT result_id::text, COALESCE(version, 1), COALESCE(level_code, ''), COALESCE(remarks, ''),
		        points, raw_score, max_score, deleted_at
		 FROM assessment_results
		 WHERE tenant_id = $1 AND event_id = $2 AND learner_id = $3
		   AND COALESCE(sub_strand_id, '00000000-0000-0000-0000-000000000000'::uuid)
		     = COALESCE($4::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
		 ORDER BY (deleted_at IS NULL) DESC, version DESC NULLS LAST
		 LIMIT 1`,
		tenantID, eventID, learnerID, nullableString(subStrand),
	).Scan(&existingID, &serverVersion, &serverLevel, &serverRemarks, &serverPoints, &serverRaw, &serverMax, &serverDeleted)
	if err != nil && err != sql.ErrNoRows {
		return gin.H{}, "FAILED", err
	}
	rowExists := err == nil
	sameContent := rowExists && !deleted && !serverDeleted.Valid &&
		serverLevel == levelCode && serverRemarks == remarks &&
		nullableFloatEquals(serverPoints, points) &&
		nullableFloatEquals(serverRaw, rawScore) &&
		nullableFloatEquals(serverMax, maxScore)

	// M9: an identical replay is a no-op and must not bump the version.
	if sameContent {
		return gin.H{
			"entity_type": item.EntityType,
			"client_uuid": item.ClientUUID,
			"status":      "APPLIED",
			"result_id":   existingID,
			"version":     serverVersion,
		}, "APPLIED", nil
	}

	conflict := false
	if rowExists {
		switch {
		case item.ClientVersion > 0 && serverVersion > item.ClientVersion:
			conflict = true
		case item.ClientVersion == 0 && !(deleted && serverDeleted.Valid):
			// Unknown base version: never overwrite a different server value silently.
			conflict = true
		}
	}
	if conflict {
		serverValues := map[string]any{
			"event_id": eventID, "learner_id": learnerID, "sub_strand_id": subStrand,
			"level_code": serverLevel, "remarks": serverRemarks,
			"points": nullFloatValue(serverPoints), "raw_score": nullFloatValue(serverRaw),
			"max_score": nullFloatValue(serverMax), "deleted": serverDeleted.Valid,
		}
		conflictID, cErr := h.recordConflict(tx, tenantID, "ASSESSMENT_RESULT", naturalID,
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

	var resultID string
	var newVersion int
	if rowExists {
		err = tx.QueryRow(
			`UPDATE assessment_results
			 SET level_code = CASE WHEN $1 THEN level_code ELSE $2 END,
			     points = CASE WHEN $1 THEN points ELSE $3 END,
			     raw_score = CASE WHEN $1 THEN raw_score ELSE $4 END,
			     max_score = CASE WHEN $1 THEN max_score ELSE $5 END,
			     remarks = CASE WHEN $1 THEN remarks ELSE $6 END,
			     version = COALESCE(version, 1) + 1,
			     server_ts = now(),
			     deleted_at = CASE WHEN $1 THEN now() ELSE NULL END
			 WHERE result_id = $7 AND tenant_id = $8
			 RETURNING result_id::text, version`,
			deleted, nullableString(levelCode), points, rawScore, maxScore, nullableString(remarks),
			existingID, tenantID,
		).Scan(&resultID, &newVersion)
	} else {
		err = tx.QueryRow(
			`INSERT INTO assessment_results
			 (tenant_id, event_id, learner_id, sub_strand_id, level_code, points, raw_score, max_score,
			  remarks, teacher_id, client_uuid, version, state, device_id, client_ts, server_ts, deleted_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, 'DRAFT', $12, $13, now(),
			         CASE WHEN $14 THEN now() ELSE NULL END)
			 ON CONFLICT (tenant_id, client_uuid) WHERE client_uuid IS NOT NULL
			 DO UPDATE SET level_code = EXCLUDED.level_code, points = EXCLUDED.points,
			   raw_score = EXCLUDED.raw_score, max_score = EXCLUDED.max_score,
			   remarks = EXCLUDED.remarks, version = assessment_results.version + 1,
			   server_ts = now(), deleted_at = EXCLUDED.deleted_at
			 RETURNING result_id::text, version`,
			tenantID, eventID, learnerID, nullableString(subStrand), nullableString(levelCode),
			points, rawScore, maxScore, nullableString(remarks), nullableString(teacherID),
			nullableString(item.ClientUUID), nullableString(deviceID), nullableString(clientTS), deleted,
		).Scan(&resultID, &newVersion)
	}
	if err != nil {
		return gin.H{}, "FAILED", err
	}

	return gin.H{
		"entity_type": item.EntityType,
		"client_uuid": item.ClientUUID,
		"status":      "APPLIED",
		"result_id":   resultID,
		"version":     newVersion,
	}, "APPLIED", nil
}

func (h *Handler) applyAttendanceMark(tx *sqlx.Tx, tenantID, userID string, item SyncItem) (gin.H, string, error) {
	registerID, _ := item.Payload["register_id"].(string)
	learnerID, _ := item.Payload["learner_id"].(string)
	status, _ := item.Payload["status"].(string)
	deleted := truthy(item.Payload["deleted"])
	if registerID == "" || learnerID == "" || (status == "" && !deleted) {
		return gin.H{}, "FAILED", &syncError{"register_id, learner_id and status are required"}
	}
	status = strings.ToUpper(status)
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

	naturalID := registerID + "|" + learnerID
	var existingID, serverStatus, serverNotes string
	var serverVersion int
	var serverDeleted sql.NullTime
	err := tx.QueryRow(
		`SELECT mark_id::text, COALESCE(version, 1), COALESCE(status, ''), COALESCE(notes, ''), deleted_at
		   FROM attendance_marks
		  WHERE tenant_id = $1 AND register_id = $2 AND learner_id = $3
		  ORDER BY (deleted_at IS NULL) DESC, version DESC NULLS LAST, updated_at DESC NULLS LAST
		  LIMIT 1`,
		tenantID, registerID, learnerID,
	).Scan(&existingID, &serverVersion, &serverStatus, &serverNotes, &serverDeleted)
	if err != nil && err != sql.ErrNoRows {
		return gin.H{}, "FAILED", err
	}
	rowExists := err == nil
	sameContent := rowExists && !deleted && !serverDeleted.Valid && serverStatus == status && serverNotes == notes
	if sameContent {
		return gin.H{
			"entity_type": item.EntityType,
			"client_uuid": item.ClientUUID,
			"status":      "APPLIED",
			"mark_id":     existingID,
			"version":     serverVersion,
		}, "APPLIED", nil
	}

	conflict := false
	if rowExists {
		switch {
		case item.ClientVersion > 0 && serverVersion > item.ClientVersion:
			conflict = true
		case item.ClientVersion == 0 && !(deleted && serverDeleted.Valid):
			// Attendance payloads used to carry no version; keep their work
			// instead of silently overwriting a newer server mark.
			conflict = true
		}
	}
	if conflict {
		serverValues := map[string]any{
			"register_id": registerID, "learner_id": learnerID,
			"status": serverStatus, "notes": serverNotes, "deleted": serverDeleted.Valid,
		}
		conflictID, cErr := h.recordConflict(tx, tenantID, "ATTENDANCE_MARK", naturalID,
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
	var newVersion int
	if rowExists {
		err = tx.QueryRow(
			`UPDATE attendance_marks
			 SET status = CASE WHEN $1 THEN status ELSE $2 END,
			     notes = CASE WHEN $1 THEN notes ELSE $3 END,
			     version = COALESCE(version, 1) + 1,
			     updated_at = now(), server_ts = now(),
			     deleted_at = CASE WHEN $1 THEN now() ELSE NULL END
			 WHERE mark_id = $4 AND tenant_id = $5
			 RETURNING mark_id::text, version`,
			deleted, status, nullableString(notes), existingID, tenantID,
		).Scan(&markID, &newVersion)
	} else {
		err = tx.QueryRow(
			`INSERT INTO attendance_marks
			 (tenant_id, register_id, learner_id, status, marked_by, notes, client_uuid, device_id, client_ts, version, server_ts, deleted_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, now(), CASE WHEN $10 THEN now() ELSE NULL END)
			 ON CONFLICT (tenant_id, client_uuid) WHERE client_uuid IS NOT NULL
			 DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, updated_at = now(),
			   version = COALESCE(attendance_marks.version, 1) + 1, server_ts = now(), deleted_at = EXCLUDED.deleted_at
			 RETURNING mark_id::text, version`,
			tenantID, registerID, learnerID, status, nullableString(userID), nullableString(notes),
			nullableString(item.ClientUUID), nullableString(deviceID), nullableString(clientTS), deleted,
		).Scan(&markID, &newVersion)
	}
	if err != nil {
		return gin.H{}, "FAILED", err
	}

	return gin.H{
		"entity_type": item.EntityType,
		"client_uuid": item.ClientUUID,
		"status":      "APPLIED",
		"mark_id":     markID,
		"version":     newVersion,
	}, "APPLIED", nil
}

// Pull returns records changed since a cursor (or legacy timestamp) so a
// device can catch up. Results are keyset-paginated on (server_ts, id) and
// include soft-deleted tombstones, version and client_uuid.
func (h *Handler) Pull(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	since := strings.TrimSpace(c.Query("since"))
	cursor := strings.TrimSpace(c.Query("cursor"))
	entityType := strings.ToUpper(strings.TrimSpace(c.Query("entity_type")))
	limit := 500
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 500 {
			limit = n
		}
	}

	type change struct {
		EntityType string         `json:"entity_type"`
		EntityID   string         `json:"entity_id"`
		ClientUUID string         `json:"client_uuid,omitempty"`
		Version    int            `json:"version"`
		Deleted    bool           `json:"deleted"`
		Values     map[string]any `json:"values"`
		ChangedAt  string         `json:"changed_at"`
	}

	cursorTS, cursorID := "", ""
	if cursor != "" {
		if i := strings.Index(cursor, "|"); i > 0 {
			cursorTS, cursorID = cursor[:i], cursor[i+1:]
			if _, err := time.Parse(time.RFC3339Nano, cursorTS); err != nil {
				validation.BadRequest(c, "Invalid cursor", []validation.FieldError{{Field: "cursor", Code: "INVALID_VALUE", Message: "cursor is not valid"}})
				return
			}
			if _, err := uuidParse(cursorID); err != nil {
				validation.BadRequest(c, "Invalid cursor", []validation.FieldError{{Field: "cursor", Code: "INVALID_VALUE", Message: "cursor is not valid"}})
				return
			}
		} else {
			validation.BadRequest(c, "Invalid cursor", []validation.FieldError{{Field: "cursor", Code: "INVALID_VALUE", Message: "cursor is not valid"}})
			return
		}
	}

	nextCursors := map[string]string{}
	changes := make([]change, 0)

	if entityType == "" || entityType == EntityAssessmentResult {
		query := `SELECT result_id::text, event_id::text, learner_id::text, COALESCE(sub_strand_id::text, ''),
			COALESCE(level_code,''), COALESCE(points, 0), COALESCE(raw_score, 0), COALESCE(max_score, 0),
			COALESCE(remarks,''), state, COALESCE(version, 1), COALESCE(client_uuid::text, ''), server_ts,
			CASE WHEN deleted_at IS NULL THEN false ELSE true END
			FROM assessment_results WHERE tenant_id = $1`
		args := []interface{}{tenantID}
		if entityType == EntityAssessmentResult && cursorTS != "" {
			query += " AND (server_ts, result_id) > ($2::timestamptz, $3::uuid)"
			args = append(args, cursorTS, cursorID)
		} else if since != "" {
			query += " AND server_ts >= $2::timestamptz"
			args = append(args, since)
		}
		query += fmt.Sprintf(" ORDER BY server_ts, result_id LIMIT %d", limit+1)
		rows, err := tx.Query(query, args...)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		entityChanges := make([]change, 0)
		for rows.Next() {
			var id, eventID, learnerID, subStrand, levelCode, remarks, state, clientUUID string
			var points, rawScore, maxScore float64
			var version int
			var changedAt time.Time
			var deleted bool
			if err := rows.Scan(&id, &eventID, &learnerID, &subStrand, &levelCode, &points,
				&rawScore, &maxScore, &remarks, &state, &version, &clientUUID, &changedAt, &deleted); err != nil {
				_ = rows.Close()
				validation.DBError(c, err)
				return
			}
			entityChanges = append(entityChanges, change{
				EntityType: EntityAssessmentResult,
				EntityID:   id,
				ClientUUID: clientUUID,
				Version:    version,
				Deleted:    deleted,
				Values: map[string]any{
					"event_id": eventID, "learner_id": learnerID, "sub_strand_id": subStrand,
					"level_code": levelCode, "points": points, "raw_score": rawScore,
					"max_score": maxScore, "remarks": remarks, "state": state,
					"version": version, "client_uuid": clientUUID, "deleted": deleted,
				},
				ChangedAt: changedAt.UTC().Format(time.RFC3339Nano),
			})
			if len(entityChanges) == limit+1 {
				break
			}
		}
		_ = rows.Close()
		if len(entityChanges) > limit {
			entityChanges = entityChanges[:limit]
		}
		if len(entityChanges) == limit {
			last := entityChanges[len(entityChanges)-1]
			nextCursors[EntityAssessmentResult] = last.ChangedAt + "|" + last.EntityID
		}
		changes = append(changes, entityChanges...)
	}

	if entityType == "" || entityType == EntityAttendanceMark {
		query := `SELECT mark_id::text, register_id::text, learner_id::text, status, COALESCE(notes,''),
			COALESCE(version, 1), COALESCE(client_uuid::text, ''), server_ts,
			CASE WHEN deleted_at IS NULL THEN false ELSE true END
			FROM attendance_marks WHERE tenant_id = $1`
		args := []interface{}{tenantID}
		if entityType == EntityAttendanceMark && cursorTS != "" {
			query += " AND (server_ts, mark_id) > ($2::timestamptz, $3::uuid)"
			args = append(args, cursorTS, cursorID)
		} else if since != "" {
			query += " AND server_ts >= $2::timestamptz"
			args = append(args, since)
		}
		query += fmt.Sprintf(" ORDER BY server_ts, mark_id LIMIT %d", limit+1)
		rows, err := tx.Query(query, args...)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		entityChanges := make([]change, 0)
		for rows.Next() {
			var id, registerID, learnerID, status, notes, clientUUID string
			var version int
			var changedAt time.Time
			var deleted bool
			if err := rows.Scan(&id, &registerID, &learnerID, &status, &notes, &version, &clientUUID, &changedAt, &deleted); err != nil {
				_ = rows.Close()
				validation.DBError(c, err)
				return
			}
			entityChanges = append(entityChanges, change{
				EntityType: EntityAttendanceMark,
				EntityID:   id,
				ClientUUID: clientUUID,
				Version:    version,
				Deleted:    deleted,
				Values: map[string]any{
					"register_id": registerID, "learner_id": learnerID, "status": status, "notes": notes,
					"version": version, "client_uuid": clientUUID, "deleted": deleted,
				},
				ChangedAt: changedAt.UTC().Format(time.RFC3339Nano),
			})
			if len(entityChanges) == limit+1 {
				break
			}
		}
		_ = rows.Close()
		if len(entityChanges) > limit {
			entityChanges = entityChanges[:limit]
		}
		if len(entityChanges) == limit {
			last := entityChanges[len(entityChanges)-1]
			nextCursors[EntityAttendanceMark] = last.ChangedAt + "|" + last.EntityID
		}
		changes = append(changes, entityChanges...)
	}

	resp := gin.H{"changes": changes, "count": len(changes), "has_more": len(nextCursors) > 0}
	if entityType != "" {
		resp["next_cursor"] = nextCursors[entityType]
	} else {
		resp["next_cursors"] = nextCursors
	}
	c.JSON(http.StatusOK, resp)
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

// ResolveConflict applies a manual resolution to the underlying entity, bumps
// its version and marks the conflict resolved.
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

	version, err := h.applyResolvedValues(tx, tenantID, strings.ToUpper(entityType), entityID, resolution, chosen)
	if err != nil {
		if _, ok := err.(*syncError); ok {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{{Field: "resolution", Code: "INVALID_VALUE", Message: err.Error()}})
		} else {
			validation.DBError(c, err)
		}
		return
	}
	raw, _ := json.Marshal(chosen)

	_, err = tx.Exec(
		`UPDATE sync_conflicts SET resolved = true, resolution_values = $1::jsonb, resolved_by = $2, resolved_at = now()
		 WHERE conflict_id = $3 AND tenant_id = $4`, string(raw), nullableString(userID), conflictID, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"conflict_id": conflictID,
		"resolution":  resolution,
		"values":      chosen,
		"version":     version,
	})
}

// applyResolvedValues writes the chosen side back to the entity table and
// returns its new version. KEEP_THEIRS leaves the server row untouched.
func (h *Handler) applyResolvedValues(tx *sqlx.Tx, tenantID, entityType, entityID, resolution string, chosen map[string]any) (int, error) {
	switch entityType {
	case EntityAssessmentResult:
		parts := strings.Split(entityID, "|")
		if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
			return 0, &syncError{"conflict entity key is invalid"}
		}
		eventID, learnerID := parts[0], parts[1]
		subStrand := ""
		if len(parts) > 2 {
			subStrand = strings.Join(parts[2:], "|")
		}
		var resultID string
		var version int
		err := tx.QueryRow(
			`SELECT result_id::text, COALESCE(version, 1)
			 FROM assessment_results
			 WHERE tenant_id = $1 AND event_id = $2 AND learner_id = $3
			   AND COALESCE(sub_strand_id, '00000000-0000-0000-0000-000000000000'::uuid)
			     = COALESCE($4::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
			 ORDER BY (deleted_at IS NULL) DESC, version DESC NULLS LAST
			 LIMIT 1`,
			tenantID, eventID, learnerID, nullableString(subStrand)).Scan(&resultID, &version)
		if err == sql.ErrNoRows {
			return 0, &syncError{"the conflicted assessment result no longer exists"}
		}
		if err != nil {
			return 0, err
		}
		if resolution == "KEEP_THEIRS" {
			return version, nil
		}
		levelCode, _ := chosen["level_code"].(string)
		remarks, _ := chosen["remarks"].(string)
		if levelCode != "" {
			levelCode = grading.NormalizeCode(levelCode)
			if !grading.IsKnownLevel(levelCode) {
				return 0, &syncError{"level_code must be EE/ME/AE/BE or EE1-BE2"}
			}
		}
		var points any
		if p, ok := grading.PointsFor(levelCode); ok {
			points = float64(p)
		} else {
			points = numberOrNil(chosen["points"])
		}
		rawScore := numberOrNil(chosen["raw_score"])
		maxScore := numberOrNil(chosen["max_score"])
		deleted := truthy(chosen["deleted"])
		err = tx.QueryRow(
			`UPDATE assessment_results
			 SET level_code = COALESCE(NULLIF($1, ''), level_code),
			     points = COALESCE($2, points), raw_score = $3, max_score = $4,
			     remarks = $5, version = COALESCE(version, 1) + 1,
			     server_ts = now(), deleted_at = CASE WHEN $6 THEN now() ELSE NULL END
			 WHERE result_id = $7 AND tenant_id = $8
			 RETURNING COALESCE(version, 1)`,
			nullableString(levelCode), points, rawScore, maxScore, nullableString(remarks),
			deleted, resultID, tenantID).Scan(&version)
		if err != nil {
			return 0, err
		}
		return version, nil

	case EntityAttendanceMark:
		parts := strings.Split(entityID, "|")
		if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
			return 0, &syncError{"conflict entity key is invalid"}
		}
		registerID, learnerID := parts[0], parts[1]
		var markID string
		var version int
		err := tx.QueryRow(
			`SELECT mark_id::text, COALESCE(version, 1)
			 FROM attendance_marks
			 WHERE tenant_id = $1 AND register_id = $2 AND learner_id = $3
			 ORDER BY (deleted_at IS NULL) DESC, version DESC NULLS LAST, updated_at DESC NULLS LAST
			 LIMIT 1`,
			tenantID, registerID, learnerID).Scan(&markID, &version)
		if err == sql.ErrNoRows {
			return 0, &syncError{"the conflicted attendance mark no longer exists"}
		}
		if err != nil {
			return 0, err
		}
		if resolution == "KEEP_THEIRS" {
			return version, nil
		}
		status, _ := chosen["status"].(string)
		if status == "" {
			return 0, &syncError{"status is required"}
		}
		notes, _ := chosen["notes"].(string)
		deleted := truthy(chosen["deleted"])
		err = tx.QueryRow(
			`UPDATE attendance_marks
			 SET status = $1, notes = $2, version = COALESCE(version, 1) + 1,
			     updated_at = now(), server_ts = now(),
			     deleted_at = CASE WHEN $3 THEN now() ELSE NULL END
			 WHERE mark_id = $4 AND tenant_id = $5
			 RETURNING COALESCE(version, 1)`,
			strings.ToUpper(status), nullableString(notes), deleted, markID, tenantID).Scan(&version)
		if err != nil {
			return 0, err
		}
		return version, nil

	default:
		return 0, &syncError{"unsupported conflict entity type"}
	}
}

func (h *Handler) recordConflict(tx *sqlx.Tx, tenantID, entityType, entityID string, clientVersion, serverVersion int, clientValues map[string]any, serverValues map[string]any) (string, error) {
	clientRaw, _ := json.Marshal(clientValues)
	serverRaw, _ := json.Marshal(serverValues)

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

// numberOrNil preserves a legitimate zero (for example raw_score = 0) while
// treating a missing field as NULL.
func numberOrNil(v any) interface{} {
	if v == nil {
		return nil
	}
	if s, ok := v.(string); ok && strings.TrimSpace(s) == "" {
		return nil
	}
	return numberOf(v)
}

func truthy(v any) bool {
	switch t := v.(type) {
	case bool:
		return t
	case string:
		return strings.EqualFold(strings.TrimSpace(t), "true")
	case float64:
		return t != 0
	case int:
		return t != 0
	}
	return false
}

func nullFloatValue(v sql.NullFloat64) any {
	if v.Valid {
		return v.Float64
	}
	return nil
}

func nullableFloatEquals(v sql.NullFloat64, want any) bool {
	if want == nil {
		return !v.Valid
	}
	if !v.Valid {
		return false
	}
	return v.Float64 == numberOf(want)
}

func uuidParse(s string) (string, error) {
	var u string
	// UUIDs are validated by Postgres in the cursor query; keep a light shape
	// check here so malformed input is rejected before the query.
	if len(s) != 36 {
		return "", fmt.Errorf("invalid uuid")
	}
	for i, r := range s {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if r != '-' {
				return "", fmt.Errorf("invalid uuid")
			}
			continue
		}
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')) {
			return "", fmt.Errorf("invalid uuid")
		}
		u = s
	}
	if u == "" {
		return "", fmt.Errorf("invalid uuid")
	}
	return u, nil
}

func numberOf(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case int:
		return float64(n)
	case int64:
		return float64(n)
	case json.Number:
		f, _ := n.Float64()
		return f
	case string:
		f, _ := strconv.ParseFloat(strings.TrimSpace(n), 64)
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
	var revoked sql.NullTime
	err := tx.QueryRow(
		`SELECT device_id::text, revoked_at FROM devices
		 WHERE tenant_id = $1 AND fingerprint = $2
		 ORDER BY (revoked_at IS NULL) DESC, created_at DESC LIMIT 1`,
		tenantID, req.Fingerprint,
	).Scan(&deviceID, &revoked)
	switch {
	case err == nil:
		if revoked.Valid {
			c.JSON(http.StatusForbidden, gin.H{"code": "DEVICE_REVOKED", "message": "This device was revoked by your school. Ask an administrator to enroll it again."})
			return
		}
		if _, err := tx.Exec(
			`UPDATE devices SET last_seen_at = now(), user_id = COALESCE($1, user_id), label = COALESCE($2, label)
			 WHERE device_id = $3 AND tenant_id = $4`,
			nullableString(userID), nullableString(req.Label), deviceID, tenantID); err != nil {
			validation.DBError(c, err)
			return
		}
	case errors.Is(err, sql.ErrNoRows):
		err = tx.QueryRow(
			`INSERT INTO devices (user_id, tenant_id, fingerprint, label)
			 VALUES ($1, $2, $3, $4) RETURNING device_id::text`,
			nullableString(userID), tenantID, req.Fingerprint, nullableString(req.Label),
		).Scan(&deviceID)
		if err != nil {
			validation.DBError(c, err)
			return
		}
	default:
		validation.DBError(c, err)
		return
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
