package learner

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TestLearnerJSSOnboardingFields checks the JSS admission fields survive
// create, get and update: house/dorm, medical conditions, previous school and
// RE option. It also checks an unknown RE option is rejected before insert.
func TestLearnerJSSOnboardingFields(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	suffix := time.Now().UnixNano()
	tenantID := fmt.Sprintf("learner-jss-%d", suffix)
	admission := fmt.Sprintf("JSS-%d", suffix%1000000)

	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		_, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "JSS Onboarding School", tenantID,
		)
		return err
	}); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM learners WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	gin.SetMode(gin.TestMode)
	handler := NewHandler(NewService(database))
	tenantTx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tenantTx.Rollback()

	call := func(handle func(*gin.Context), method, path, body string, params map[string]string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("tenant_id", tenantID)
		c.Set("tx", tenantTx.Tx)
		for key, value := range params {
			c.Params = append(c.Params, gin.Param{Key: key, Value: value})
		}
		handle(c)
		return recorder
	}

	badRE := call(handler.CreateLearner, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":%q,"first_name":"Bad","last_name":"RE","re_option":"XYZ"}`, admission), nil)
	if badRE.Code != http.StatusBadRequest {
		t.Fatalf("invalid re_option: status = %d, want 400, body = %s", badRE.Code, badRE.Body.String())
	}

	created := call(handler.CreateLearner, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":%q,"first_name":"Jss","last_name":"Learner","house_dorm":"Nyati","medical_conditions":"Asthma","previous_school":"Moi Primary","re_option":"CRE"}`, admission), nil)
	if created.Code != http.StatusCreated {
		t.Fatalf("create learner: status = %d, body = %s", created.Code, created.Body.String())
	}
	var createResp struct {
		LearnerID string `json:"learner_id"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &createResp); err != nil {
		t.Fatalf("decode create: %v", err)
	}

	got := call(handler.GetLearner, http.MethodGet, "/api/v1/learners/"+createResp.LearnerID, "",
		map[string]string{"id": createResp.LearnerID})
	if got.Code != http.StatusOK {
		t.Fatalf("get learner: status = %d, body = %s", got.Code, got.Body.String())
	}
	var fetched Learner
	if err := json.Unmarshal(got.Body.Bytes(), &fetched); err != nil {
		t.Fatalf("decode get: %v", err)
	}
	if fetched.HouseDorm != "Nyati" || fetched.MedicalConditions != "Asthma" ||
		fetched.PreviousSchool != "Moi Primary" || fetched.REOption != "CRE" {
		t.Fatalf("get learner fields = %+v", fetched)
	}

	updated := call(handler.UpdateLearner, http.MethodPatch, "/api/v1/learners/"+createResp.LearnerID,
		`{"house_dorm":"Simba","medical_conditions":"None","previous_school":"ABC Academy","re_option":"IRE"}`,
		map[string]string{"id": createResp.LearnerID})
	if updated.Code != http.StatusOK {
		t.Fatalf("update learner: status = %d, body = %s", updated.Code, updated.Body.String())
	}
	gotAgain := call(handler.GetLearner, http.MethodGet, "/api/v1/learners/"+createResp.LearnerID, "",
		map[string]string{"id": createResp.LearnerID})
	if err := json.Unmarshal(gotAgain.Body.Bytes(), &fetched); err != nil {
		t.Fatalf("decode get after update: %v", err)
	}
	if fetched.HouseDorm != "Simba" || fetched.MedicalConditions != "None" ||
		fetched.PreviousSchool != "ABC Academy" || fetched.REOption != "IRE" {
		t.Fatalf("updated learner fields = %+v", fetched)
	}
}

// TestGuardianJSSOnboardingFields checks the guardian admission fields are
// stored: guardian ID, secondary phone, village, occupation and consent flags.
func TestGuardianJSSOnboardingFields(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	suffix := time.Now().UnixNano()
	tenantID := fmt.Sprintf("guardian-jss-%d", suffix)
	admission := fmt.Sprintf("GJ-%d", suffix%1000000)
	var learnerID string

	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Guardian JSS School", tenantID,
		); err != nil {
			return err
		}
		return tx.QueryRow(
			`INSERT INTO learners (tenant_id, admission_number, first_name, last_name)
			 VALUES ($1, $2, 'Guardian', 'Jss') RETURNING learner_id::text`,
			tenantID, admission,
		).Scan(&learnerID)
	}); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM learner_guardians WHERE learner_id = $1`, learnerID)
			_, _ = tx.Exec(`DELETE FROM guardians WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM learners WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	gin.SetMode(gin.TestMode)
	handler := NewHandler(NewService(database))
	tenantTx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tenantTx.Rollback()

	call := func(handle func(*gin.Context), method, path, body string, params map[string]string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("tenant_id", tenantID)
		c.Set("tx", tenantTx.Tx)
		for key, value := range params {
			c.Params = append(c.Params, gin.Param{Key: key, Value: value})
		}
		handle(c)
		return recorder
	}

	created := call(handler.CreateGuardian, http.MethodPost, "/api/v1/guardians",
		`{"first_name":"Grace","last_name":"Wanjiku","phone_number":"254711000111","alt_phone":"254722000222","id_number":"12345678","village":"Kapsabet","occupation":"Farmer","consent_photo":true,"consent_medical":true,"consent_data":true}`, nil)
	if created.Code != http.StatusCreated {
		t.Fatalf("create guardian: status = %d, body = %s", created.Code, created.Body.String())
	}
	var createResp struct {
		GuardianID string `json:"guardian_id"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &createResp); err != nil {
		t.Fatalf("decode create guardian: %v", err)
	}

	var storedIDNumber string
	if err := tenantTx.QueryRow(
		`SELECT COALESCE(id_no_enc, '') FROM guardians WHERE guardian_id = $1 AND tenant_id = $2`,
		createResp.GuardianID, tenantID,
	).Scan(&storedIDNumber); err != nil {
		t.Fatalf("read stored id number: %v", err)
	}
	if storedIDNumber != "12345678" {
		t.Fatalf("stored id_no_enc = %q, want 12345678", storedIDNumber)
	}

	linked := call(handler.LinkGuardian, http.MethodPost, "/api/v1/learners/"+learnerID+"/guardians",
		fmt.Sprintf(`{"guardian_id":%q,"relationship":"MOTHER"}`, createResp.GuardianID),
		map[string]string{"id": learnerID})
	if linked.Code != http.StatusCreated {
		t.Fatalf("link guardian: status = %d, body = %s", linked.Code, linked.Body.String())
	}

	listed := call(handler.ListLearnerGuardians, http.MethodGet, "/api/v1/learners/"+learnerID+"/guardians", "",
		map[string]string{"id": learnerID})
	if listed.Code != http.StatusOK {
		t.Fatalf("list guardians: status = %d, body = %s", listed.Code, listed.Body.String())
	}
	var links []GuardianLink
	if err := json.Unmarshal(listed.Body.Bytes(), &links); err != nil {
		t.Fatalf("decode guardians: %v", err)
	}
	if len(links) != 1 {
		t.Fatalf("got %d guardian links, want 1", len(links))
	}
	g := links[0]
	if g.AltPhone != "254722000222" || g.Village != "Kapsabet" || g.Occupation != "Farmer" ||
		!g.ConsentPhoto || !g.ConsentMedical || !g.ConsentData {
		t.Fatalf("guardian link fields = %+v", g)
	}
}

// TestGuardianOnboardingFieldsCanBeEditedAfterCreation checks the guardian card
// created with the JSS onboarding fields can be changed later through the edit
// endpoint, including consent flags.
func TestGuardianOnboardingFieldsCanBeEditedAfterCreation(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	suffix := time.Now().UnixNano()
	tenantID := fmt.Sprintf("guardian-edit-%d", suffix)

	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		_, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Guardian Edit School", tenantID,
		)
		return err
	}); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM guardians WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	gin.SetMode(gin.TestMode)
	handler := NewHandler(NewService(database))
	tenantTx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tenantTx.Rollback()

	call := func(handle func(*gin.Context), method, path, body string, params map[string]string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		if body != "" {
			c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
		} else {
			c.Request = httptest.NewRequest(method, path, nil)
		}
		c.Set("tenant_id", tenantID)
		c.Set("tx", tenantTx.Tx)
		for key, value := range params {
			c.Params = append(c.Params, gin.Param{Key: key, Value: value})
		}
		handle(c)
		return recorder
	}

	created := call(handler.CreateGuardian, http.MethodPost, "/api/v1/guardians",
		`{"first_name":"Grace","last_name":"Wanjiku","phone_number":"254711000111","consent_photo":false,"consent_medical":false,"consent_data":false}`, nil)
	if created.Code != http.StatusCreated {
		t.Fatalf("create guardian: status = %d, body = %s", created.Code, created.Body.String())
	}
	var createResp struct {
		GuardianID string `json:"guardian_id"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &createResp); err != nil {
		t.Fatalf("decode create guardian: %v", err)
	}

	updated := call(handler.UpdateGuardian, http.MethodPatch, "/api/v1/guardians/"+createResp.GuardianID,
		`{"id_number":"87654321","alt_phone":"254722000222","village":"Eldoret","occupation":"Teacher","consent_photo":true,"consent_medical":true,"consent_data":true}`,
		map[string]string{"id": createResp.GuardianID})
	if updated.Code != http.StatusOK {
		t.Fatalf("update guardian: status = %d, body = %s", updated.Code, updated.Body.String())
	}

	got := call(handler.GetGuardian, http.MethodGet, "/api/v1/guardians/"+createResp.GuardianID, "",
		map[string]string{"id": createResp.GuardianID})
	if got.Code != http.StatusOK {
		t.Fatalf("get guardian: status = %d, body = %s", got.Code, got.Body.String())
	}
	var guardian struct {
		IDNumber       string `json:"id_number"`
		AltPhone       string `json:"alt_phone"`
		Village        string `json:"village"`
		Occupation     string `json:"occupation"`
		ConsentPhoto   bool   `json:"consent_photo"`
		ConsentMedical bool   `json:"consent_medical"`
		ConsentData    bool   `json:"consent_data"`
	}
	if err := json.Unmarshal(got.Body.Bytes(), &guardian); err != nil {
		t.Fatalf("decode guardian: %v", err)
	}
	if guardian.IDNumber != "87654321" || guardian.AltPhone != "254722000222" ||
		guardian.Village != "Eldoret" || guardian.Occupation != "Teacher" ||
		!guardian.ConsentPhoto || !guardian.ConsentMedical || !guardian.ConsentData {
		t.Fatalf("edited guardian = %+v", guardian)
	}
}

// TestGuardianOnboardingFieldsClearedByEmptyString confirms that sending an
// empty string for village and occupation clears those optional text fields
// instead of leaving the previously stored value in place.
func TestGuardianOnboardingFieldsClearedByEmptyString(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	suffix := time.Now().UnixNano()
	tenantID := fmt.Sprintf("guardian-clear-%d", suffix)

	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		_, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Guardian Clear School", tenantID,
		)
		return err
	}); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM guardians WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	gin.SetMode(gin.TestMode)
	handler := NewHandler(NewService(database))
	tenantTx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tenantTx.Rollback()

	call := func(handle func(*gin.Context), method, path, body string, params map[string]string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		if body != "" {
			c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
		} else {
			c.Request = httptest.NewRequest(method, path, nil)
		}
		c.Set("tenant_id", tenantID)
		c.Set("tx", tenantTx.Tx)
		for key, value := range params {
			c.Params = append(c.Params, gin.Param{Key: key, Value: value})
		}
		handle(c)
		return recorder
	}

	created := call(handler.CreateGuardian, http.MethodPost, "/api/v1/guardians",
		`{"first_name":"Grace","last_name":"Wanjiku","phone_number":"254711000111","village":"Kapsabet","occupation":"Farmer"}`, nil)
	if created.Code != http.StatusCreated {
		t.Fatalf("create guardian: status = %d, body = %s", created.Code, created.Body.String())
	}
	var createResp struct {
		GuardianID string `json:"guardian_id"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &createResp); err != nil {
		t.Fatalf("decode create guardian: %v", err)
	}

	updated := call(handler.UpdateGuardian, http.MethodPatch, "/api/v1/guardians/"+createResp.GuardianID,
		`{"village":"","occupation":""}`,
		map[string]string{"id": createResp.GuardianID})
	if updated.Code != http.StatusOK {
		t.Fatalf("update guardian: status = %d, body = %s", updated.Code, updated.Body.String())
	}

	got := call(handler.GetGuardian, http.MethodGet, "/api/v1/guardians/"+createResp.GuardianID, "",
		map[string]string{"id": createResp.GuardianID})
	if got.Code != http.StatusOK {
		t.Fatalf("get guardian: status = %d, body = %s", got.Code, got.Body.String())
	}
	var guardian struct {
		Village    string `json:"village"`
		Occupation string `json:"occupation"`
	}
	if err := json.Unmarshal(got.Body.Bytes(), &guardian); err != nil {
		t.Fatalf("decode guardian: %v", err)
	}
	if guardian.Village != "" || guardian.Occupation != "" {
		t.Fatalf("cleared fields not empty: village=%q occupation=%q", guardian.Village, guardian.Occupation)
	}
}
