package auth

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/config"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/redis/go-redis/v9"
)

// Handler exposes the authentication HTTP endpoints. Token verification is
// shared with middleware.TenantContextMiddleware; this type owns the flows that
// create or rotate credentials.
type Handler struct {
	service  *AuthService
	database *db.DB
	jwt      *JWTManager
	redis    *redis.Client
	// idleTTL and absoluteTTL bound refresh-token reuse. Zero disables the
	// check (handlers built without SetSessionPolicy keep old behaviour).
	idleTTL     time.Duration
	absoluteTTL time.Duration
}

// SetSessionPolicy configures server-side idle and absolute session limits
// enforced when a refresh token is presented.
func (h *Handler) SetSessionPolicy(idleTTL, absoluteTTL time.Duration) {
	h.idleTTL = idleTTL
	h.absoluteTTL = absoluteTTL
}

// loginLockThresholds control the login slow-down. Failures are counted per
// account+IP (so one hostile address cannot lock the account for everyone),
// with a progressive delay on the account counter after three misses.
const (
	loginPairLockAfter = 10
	loginPairWindow    = 15 * time.Minute
	loginAccountWindow = 15 * time.Minute
	loginDelayAfter    = 3
)

func loginAccountKey(identifier string) string {
	return "rl:login:fail:acct:" + strings.ToLower(strings.TrimSpace(identifier))
}

func loginPairKey(identifier, ip string) string {
	return "rl:login:fail:ip:" + strings.ToLower(strings.TrimSpace(identifier)) + ":" + ip
}

func loginRetryAfter(ttl time.Duration) int {
	minutes := int(ttl.Minutes()) + 1
	if minutes < 1 {
		minutes = 1
	}
	return minutes
}

func NewHandler(service *AuthService, database *db.DB, jwt *JWTManager, redisClient *redis.Client) *Handler {
	return &Handler{
		service:  service,
		database: database,
		jwt:      jwt,
		redis:    redisClient,
	}
}

type loginRequest struct {
	// Identifier accepts an email address or a phone number.
	Identifier string `json:"identifier"`
	// Email is accepted as an alias for identifier by older clients.
	Email string `json:"email"`
	// Password is the only credential; OTP sign-in lives on /auth/otp/*.
	Password string `json:"password"`
	// Subdomain or school_code narrows the lookup when an identifier exists in
	// more than one school.
	Subdomain  string `json:"subdomain"`
	TenantCode string `json:"tenant_code"`
}

// loginMembership is the membership row read during sign-in.
type loginMembership struct {
	TenantID   string `db:"tenant_id"`
	SchoolName string `db:"school_name"`
	Subdomain  string `db:"subdomain"`
	Role       string `db:"role"`
}

// Membership represents a user's membership in a school.
type Membership struct {
	TenantID   string `json:"tenant_id"`
	SchoolName string `json:"school_name"`
	Subdomain  string `json:"subdomain"`
	Role       string `json:"role"`
	// Status is the membership status. The school picker reads it to mark the
	// card active, and a missing value used to crash the page.
	Status     string `json:"status"`
	County     string `json:"county"`
	SchoolType string `json:"school_type"`
}

// Login validates a password and returns an access/refresh token pair.
//
// The canonical schema keeps identity in users and school membership in
// tenant_memberships, so a user may belong to several schools with a different
// role in each. The token is scoped to one membership.
//
// If the user has multiple active memberships and no tenant_code was provided,
// all memberships are returned so the client can present a school picker.
// If a tenant_code was provided, only that membership is used.
func (h *Handler) Login(c *gin.Context) {
	var req loginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_REQUEST", "message": "Invalid request body"})
		return
	}

	identifier := strings.TrimSpace(req.Identifier)
	if identifier == "" {
		identifier = strings.TrimSpace(req.Email)
	}
	if identifier == "" || req.Password == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_REQUEST", "message": "Identifier and password are required"})
		return
	}

	// Per-account+IP lockout via Redis. Failures from another address must not
	// block the account owner, so the hard limit is keyed on the pair. The
	// account counter adds a short progressive delay instead of a wall.
	clientIP := c.ClientIP()
	pairKey := loginPairKey(identifier, clientIP)
	acctKey := loginAccountKey(identifier)
	if h.redis != nil {
		if n, _ := h.redis.Get(c.Request.Context(), pairKey).Int(); n >= loginPairLockAfter {
			ttl, _ := h.redis.TTL(c.Request.Context(), pairKey).Result()
			minutes := loginRetryAfter(ttl)
			c.Header("Retry-After", strconv.Itoa(minutes*60))
			c.JSON(http.StatusTooManyRequests, gin.H{
				"code":    "ACCOUNT_LOCKED",
				"message": "Too many failed attempts from this device. Try again in " + strconv.Itoa(minutes) + " minute(s).",
			})
			return
		}
		if n, _ := h.redis.Get(c.Request.Context(), acctKey).Int(); n >= loginDelayAfter {
			delay := 1 << min(n-loginDelayAfter, 2)
			if delay > 4 {
				delay = 4
			}
			select {
			case <-time.After(time.Duration(delay) * time.Second):
			case <-c.Request.Context().Done():
				return
			}
		}
	}

	tenantCode := strings.TrimSpace(req.Subdomain)
	if tenantCode == "" {
		tenantCode = strings.TrimSpace(req.TenantCode)
	}

	// A school address must point at a real, active school before any password is
	// checked, so an unknown subdomain answers "School not found" instead of
	// looking like a wrong password.
	if hostCode := requestSchoolCode(c); hostCode != "" {
		if !h.ensureSchoolHostActive(c, hostCode) {
			return
		}
	}

	var (
		userID       string
		passwordHash string
	)

	// auth_lookup_credentials is a SECURITY DEFINER function owned by the
	// migration/app role. It performs the identifier lookup without granting
	// the public login path a broad SAAS_ADMIN session role; the function is
	// the only thing exposed, and it returns no rows unless the account is
	// active. This also keeps the query identical to the previous ordering
	// rule that prefers a real email/phone over an email_norm-only shell row.
	if err := h.database.QueryRowContext(c.Request.Context(),
		`SELECT user_id, password_hash FROM auth_lookup_credentials($1)`,
		identifier,
	).Scan(&userID, &passwordHash); err != nil ||
		!VerifyPassword(passwordHash, req.Password) {
		if h.redis != nil {
			if n, _ := h.redis.Incr(c.Request.Context(), pairKey).Result(); n == 1 {
				h.redis.Expire(c.Request.Context(), pairKey, loginPairWindow)
			}
			if n, _ := h.redis.Incr(c.Request.Context(), acctKey).Result(); n == 1 {
				h.redis.Expire(c.Request.Context(), acctKey, loginAccountWindow)
			}
		}
		c.JSON(http.StatusUnauthorized, gin.H{"code": "INVALID_CREDENTIALS", "message": "Invalid credentials"})
		return
	}
	// Clear the failure counters on success.
	if h.redis != nil {
		h.redis.Del(c.Request.Context(), pairKey, acctKey)
	}

	h.issueLoginSession(c, userID, tenantCode)
}

// issueLoginSession resolves the active membership(s) of an authenticated
// user and either mints a tenant-scoped session or returns the school list
// for the picker. Password login and OTP login both call it, so the two
// sign-in paths enforce identical membership, role and RLS rules.
func (h *Handler) issueLoginSession(c *gin.Context, userID, tenantCode string) {
	// A school address only signs users in to that school. The host wins over
	// any tenant code the client sent, so a school host cannot open another
	// school's session.
	hostCode := requestSchoolCode(c)
	host := requestHost(c)
	if hostCode != "" {
		tenantCode = hostCode
		if !h.ensureSchoolHostActive(c, hostCode) {
			return
		}
	} else if config.PlatformDomain() == "" && !isLocalHostname(host) {
		// Without a platform domain the API cannot tell a school address from the
		// platform address. Refuse instead of quietly allowing school sign-in on
		// the platform host.
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"code":    "PLATFORM_DOMAIN_NOT_CONFIGURED",
			"message": "School sign-in is not configured for this address. Set PLATFORM_DOMAIN on the API.",
		})
		return
	}
	platformHost := hostCode == "" && isPlatformHost(host)
	// Resolve the membership(s) that may mint a session for this user.
	// tenant_memberships is FORCE-RLS protected. Read the user's memberships in
	// a short transaction scoped to that user: the self-select policy allows it
	// and no other tenant's rows become visible during login.
	tx2, err := h.database.BeginTxx(c.Request.Context(), nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return
	}
	defer func() { _ = tx2.Rollback() }()
	if _, err := tx2.Exec(
		`SELECT set_config('app.current_user_id', $1, true)`, userID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return
	}

	// Resolve membership and school in one query. The school row is visible
	// through schools_member_select because app.current_user_id is set above;
	// filtering here also avoids a pre-auth schools lookup that RLS denied.
	var memberships []loginMembership
	if err := tx2.Select(
		&memberships,
		`SELECT tm.tenant_id, s.school_name, s.subdomain, tm.role
		  FROM tenant_memberships tm
		  JOIN schools s ON s.tenant_id = tm.tenant_id
		  WHERE tm.user_id = $1 AND tm.status = 'ACTIVE' AND s.status IN ('ACTIVE', 'PAUSED', 'SUSPENDED')
		    AND ($2 = '' OR s.subdomain = $2 OR tm.tenant_id = $2)
		  ORDER BY tm.created_at`,
		userID, tenantCode,
	); err != nil || len(memberships) == 0 {
		// Distinguish "suspended school" from "no membership". Both refuse the
		// session, but only one has an action the user can take, so the login
		// screen must name it instead of showing a generic refusal.
		if err == nil {
			var suspended []string
			_ = tx2.Select(&suspended,
				`SELECT DISTINCT s.status
				   FROM tenant_memberships tm
				   JOIN schools s ON s.tenant_id = tm.tenant_id
				  WHERE tm.user_id = $1 AND tm.status = 'ACTIVE' AND s.status NOT IN ('ACTIVE', 'PAUSED', 'SUSPENDED')
				    AND ($2 = '' OR s.subdomain = $2 OR tm.tenant_id = $2)`,
				userID, tenantCode,
			)
			if len(suspended) > 0 {
				c.JSON(http.StatusForbidden, gin.H{
					"code":    "TENANT_SUSPENDED",
					"message": "This school's account is closed. Contact your school administrator.",
				})
				return
			}
		}
		if hostCode != "" {
			c.JSON(http.StatusForbidden, gin.H{
				"code":    "NO_ACTIVE_SCHOOL",
				"message": "This account is not a member of this school. Sign in at your school's own address.",
			})
			return
		}
		c.JSON(http.StatusForbidden, gin.H{"code": "NO_ACTIVE_SCHOOL", "message": "No active school membership"})
		return
	}
	// The platform address opens only platform sessions. A school membership
	// found there is sent to that school's own address instead of minting a
	// school session on the platform host.
	if platformHost {
		platformOnly := make([]loginMembership, 0, len(memberships))
		for _, m := range memberships {
			if isPlatformTenantSubdomain(m.Subdomain) || isPlatformRole(m.Role) {
				platformOnly = append(platformOnly, m)
			}
		}
		if len(platformOnly) == 0 {
			respondSchoolAddress(c, memberships)
			return
		}
		memberships = platformOnly
	}
	// A user can hold several roles in the same school, and every one of those
	// rows matches a requested school code. Keep one entry so the client does
	// not show the same school twice in the picker.
	if tenantCode != "" && len(memberships) > 1 {
		memberships = memberships[:1]
	}
	// Login used to mint only the selected membership's role while /auth/refresh
	// re-read every active role in that school, so the same session changed
	// permissions after a refresh. Read them here, under the same user-scoped
	// transaction and before it is rolled back, and mint the same set both paths
	// produce.
	var tenantRoles []string
	if len(memberships) == 1 {
		_ = tx2.Select(&tenantRoles,
			`SELECT role FROM tenant_memberships
			 WHERE user_id = $1 AND tenant_id = $2 AND status = 'ACTIVE'
			 ORDER BY created_at`,
			userID, memberships[0].TenantID,
		)
	}
	_ = tx2.Rollback()

	// If there's only one membership (or one was requested), auto-select it
	// Otherwise, return all memberships for the client to show a school picker
	if len(memberships) == 1 {
		m := memberships[0]
		roles := tenantRoles
		if len(roles) == 0 {
			roles = []string{m.Role}
		}
		tokenPair, err := h.jwt.GenerateTokenPair(userID, m.TenantID, roles)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "TOKEN_ERROR", "message": "Failed to create session"})
			return
		}

		if err := h.persistRefreshToken(userID, tokenPair.RefreshToken); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to store refresh token"})
			return
		}

		h.setSessionCookies(c, tokenPair)

		c.JSON(http.StatusOK, gin.H{
			"token_pair": tokenPair,
			"user_id":    userID,
			"tenant_id":  m.TenantID,
			"roles":      roles,
		})
		return
	}

	// Multiple memberships and no specific tenant requested - return all for school picker
	membershipResponses := make([]Membership, len(memberships))
	for i, m := range memberships {
		membershipResponses[i] = Membership{
			TenantID:   m.TenantID,
			SchoolName: m.SchoolName,
			Subdomain:  m.Subdomain,
			Role:       m.Role,
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"memberships":               membershipResponses,
		"user_id":                   userID,
		"requires_tenant_selection": true,
	})
}

// respondSchoolAddress refuses a school sign-in on the platform address and
// names the school address(es) the account can use. It redirects automatically
// when the account has one school.
func respondSchoolAddress(c *gin.Context, memberships []loginMembership) {
	type schoolLink struct {
		SchoolName string `json:"school_name"`
		Subdomain  string `json:"subdomain"`
		URL        string `json:"url,omitempty"`
	}
	seen := map[string]bool{}
	links := make([]schoolLink, 0, len(memberships))
	for _, m := range memberships {
		sub := strings.ToLower(strings.TrimSpace(m.Subdomain))
		if sub == "" || seen[sub] || isPlatformTenantSubdomain(sub) {
			continue
		}
		seen[sub] = true
		link := schoolLink{SchoolName: m.SchoolName, Subdomain: sub}
		if config.PlatformDomain() != "" {
			link.URL = config.SchoolBaseURL(sub) + "/login"
		}
		links = append(links, link)
	}
	resp := gin.H{
		"code":    "USE_SCHOOL_ADDRESS",
		"message": "School accounts sign in at their school address, not at the platform address.",
		"schools": links,
	}
	if len(links) == 1 && links[0].URL != "" {
		resp["redirect_url"] = links[0].URL
		resp["message"] = "School accounts sign in at their school address. Redirecting to " + links[0].URL + "."
	}
	c.JSON(http.StatusForbidden, resp)
}
