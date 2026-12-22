package platform

import (
	"context"
	"net/http"
	"os"
	"sort"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type exportJob struct {
	JobID     string    `json:"job_id"`
	TenantID  string    `json:"tenant_id"`
	Status    string    `json:"status"`
	Error     string    `json:"error,omitempty"`
	FilePath  string    `json:"-"`
	Size      int64     `json:"size,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

const exportJobTTL = time.Hour
const exportJobMax = 1000

func (h *Handler) GetExportJob(c *gin.Context) {
	jobID := c.Param("job_id")
	h.exportMu.Lock()
	h.evictExportJobsLocked()
	job, ok := h.exportJobs[jobID]
	var copy exportJob
	if ok {
		copy = *job
	}
	h.exportMu.Unlock()
	if !ok || copy.TenantID != c.Param("id") {
		validation.NotFound(c, "Export job not found")
		return
	}
	c.JSON(http.StatusOK, copy)
}

func (h *Handler) DownloadExportJob(c *gin.Context) {
	jobID := c.Param("job_id")
	h.exportMu.Lock()
	h.evictExportJobsLocked()
	job, ok := h.exportJobs[jobID]
	var filePath string
	var tenantID string
	status := ""
	if ok {
		filePath = job.FilePath
		tenantID = job.TenantID
		status = job.Status
	}
	h.exportMu.Unlock()
	if !ok || tenantID != c.Param("id") {
		validation.NotFound(c, "Export job not found")
		return
	}
	if status != "done" {
		c.JSON(http.StatusConflict, gin.H{"code": "EXPORT_NOT_READY", "message": "Export is not ready yet"})
		return
	}
	c.Header("Content-Disposition", "attachment; filename=\"tenant-"+tenantID+".json\"")
	f, err := os.Open(filePath)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer func() { _ = f.Close() }()
	info, err := f.Stat()
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.DataFromReader(http.StatusOK, info.Size(), "application/json", f, nil)
}

func (h *Handler) AsyncExportTenant(c *gin.Context) {
	tenantID := c.Param("id")
	var exists bool
	if err := h.q(c).QueryRow(`SELECT EXISTS(SELECT 1 FROM schools WHERE tenant_id = $1)`, tenantID).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Tenant not found")
		return
	}
	job := &exportJob{
		JobID:     uuid.NewString(),
		TenantID:  tenantID,
		Status:    "queued",
		CreatedAt: time.Now(),
		UpdatedAt: time.Now(),
	}
	h.exportMu.Lock()
	h.evictExportJobsLocked()
	h.exportJobs[job.JobID] = job
	h.exportMu.Unlock()

	go h.doExport(context.Background(), tenantID, job)
	c.JSON(http.StatusAccepted, gin.H{"job_id": job.JobID, "status": "queued"})
}

func (h *Handler) doExport(ctx context.Context, tenantID string, job *exportJob) {
	h.exportMu.Lock()
	job.Status = "running"
	job.UpdatedAt = time.Now()
	h.exportMu.Unlock()

	data, err := h.buildTenantExport(ctx, tenantID)
	if err != nil {
		h.exportMu.Lock()
		job.Status = "failed"
		job.Error = err.Error()
		job.UpdatedAt = time.Now()
		h.exportMu.Unlock()
		return
	}
	f, err := os.CreateTemp("", "tenant-export-*.json")
	if err != nil {
		h.exportMu.Lock()
		job.Status = "failed"
		job.Error = err.Error()
		job.UpdatedAt = time.Now()
		h.exportMu.Unlock()
		return
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(f.Name())
		h.exportMu.Lock()
		job.Status = "failed"
		job.Error = err.Error()
		job.UpdatedAt = time.Now()
		h.exportMu.Unlock()
		return
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(f.Name())
		h.exportMu.Lock()
		job.Status = "failed"
		job.Error = err.Error()
		job.UpdatedAt = time.Now()
		h.exportMu.Unlock()
		return
	}
	h.exportMu.Lock()
	job.FilePath = f.Name()
	job.Size = int64(len(data))
	job.Status = "done"
	job.UpdatedAt = time.Now()
	h.exportMu.Unlock()
}

func (h *Handler) evictExportJobsLocked() {
	now := time.Now()
	for id, j := range h.exportJobs {
		if j.Status == "done" || j.Status == "failed" {
			if now.Sub(j.UpdatedAt) > exportJobTTL {
				_ = os.Remove(j.FilePath)
				delete(h.exportJobs, id)
			}
		}
	}
	if len(h.exportJobs) <= exportJobMax {
		return
	}
	type cand struct {
		id       string
		finished bool
		t        time.Time
	}
	cands := make([]cand, 0, len(h.exportJobs))
	for id, j := range h.exportJobs {
		finished := j.Status == "done" || j.Status == "failed"
		cands = append(cands, cand{id: id, finished: finished, t: j.UpdatedAt})
	}
	sort.Slice(cands, func(i, k int) bool {
		if cands[i].finished != cands[k].finished {
			return cands[i].finished
		}
		return cands[i].t.Before(cands[k].t)
	})
	toRemove := len(h.exportJobs) - exportJobMax
	for i := 0; i < toRemove && i < len(cands); i++ {
		if j, ok := h.exportJobs[cands[i].id]; ok {
			_ = os.Remove(j.FilePath)
		}
		delete(h.exportJobs, cands[i].id)
	}
}
