package auth

import (
	"net/http"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
)

const (
	AccessCookie  = "access_token"
	RefreshCookie = "refresh_token"
	CSRFCookie    = "csrf_token"

	// Cookie names with the __Host- prefix. The prefix makes the browser
	// refuse a cookie that has a Domain attribute or is not Secure, so one
	// school's session can never be scoped to another school's subdomain.
	HostAccessCookie  = "__Host-" + AccessCookie
	HostRefreshCookie = "__Host-" + RefreshCookie
	HostCSRFCookie    = "__Host-" + CSRFCookie
)

// sessionCookieNames chooses the cookie names and refresh path for this
// response. Production runs on HTTPS and gets __Host- cookies with Path=/;
// local HTTP development keeps the plain names so sign-in still works.
func sessionCookieNames(c *gin.Context) (access, refresh, csrf, refreshPath string) {
	if secureCookie(c) {
		return HostAccessCookie, HostRefreshCookie, HostCSRFCookie, "/"
	}
	return AccessCookie, RefreshCookie, CSRFCookie, "/api/v1/auth"
}

// ReadSessionCookie reads a session cookie by its base name, accepting both
// the __Host- prefixed name and the legacy plain name.
func ReadSessionCookie(c *gin.Context, base string) (string, error) {
	if v, err := c.Cookie("__Host-" + base); err == nil && v != "" {
		return v, nil
	}
	return c.Cookie(base)
}

// ReadCSRFCookie returns the readable CSRF token from either cookie name.
func ReadCSRFCookie(c *gin.Context) string {
	if v, err := ReadSessionCookie(c, CSRFCookie); err == nil {
		return v
	}
	return ""
}

// setSessionCookies writes the browser session. Access and refresh tokens are
// HttpOnly so XSS cannot read them; the CSRF token is deliberately readable by
// JavaScript so the SPA can echo it in the X-CSRF-Token header (double submit).
// secureCookie decides the Secure attribute. It is secure by default: a
// deployment that forgets to set APP_ENV must not silently downgrade session
// cookies to plaintext-capable. Only an explicit development/test environment
// turns it off, and TLS terminated in front of the app always wins.
func secureCookie(c *gin.Context) bool {
	if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(os.Getenv("APP_ENV"))) {
	case "development", "dev", "test", "testing", "local":
		return false
	default:
		return true
	}
}

func (h *Handler) setSessionCookies(c *gin.Context, pair *TokenPair) {
	secure := secureCookie(c)

	accessMaxAge := int(pair.ExpiresIn)
	if accessMaxAge <= 0 {
		accessMaxAge = 15 * 60
	}
	refreshMaxAge := int(h.jwt.RefreshTTL().Seconds())
	if refreshMaxAge <= 0 {
		refreshMaxAge = 30 * 24 * 60 * 60
	}

	accessName, refreshName, csrfName, refreshPath := sessionCookieNames(c)
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     accessName,
		Value:    pair.AccessToken,
		Path:     "/",
		MaxAge:   accessMaxAge,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     refreshName,
		Value:    pair.RefreshToken,
		Path:     refreshPath,
		MaxAge:   refreshMaxAge,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     csrfName,
		Value:    GenerateResetToken(),
		Path:     "/",
		MaxAge:   refreshMaxAge,
		HttpOnly: false,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
}

func clearSessionCookies(c *gin.Context) {
	secure := secureCookie(c)
	for _, cookie := range []struct {
		name, path string
		httpOnly   bool
	}{
		{AccessCookie, "/", true},
		{RefreshCookie, "/api/v1/auth", true},
		{RefreshCookie, "/", true},
		{CSRFCookie, "/", false},
		{HostAccessCookie, "/", true},
		{HostRefreshCookie, "/", true},
		{HostCSRFCookie, "/", false},
	} {
		http.SetCookie(c.Writer, &http.Cookie{
			Name:     cookie.name,
			Value:    "",
			Path:     cookie.path,
			MaxAge:   -1,
			HttpOnly: cookie.httpOnly,
			Secure:   secure || strings.HasPrefix(cookie.name, "__Host-"),
			SameSite: http.SameSiteLaxMode,
		})
	}
}
