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
)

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

	http.SetCookie(c.Writer, &http.Cookie{
		Name:     AccessCookie,
		Value:    pair.AccessToken,
		Path:     "/",
		MaxAge:   accessMaxAge,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     RefreshCookie,
		Value:    pair.RefreshToken,
		Path:     "/api/v1/auth",
		MaxAge:   refreshMaxAge,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     CSRFCookie,
		Value:    GenerateResetToken(),
		Path:     "/",
		MaxAge:   refreshMaxAge,
		HttpOnly: false,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
}

func clearSessionCookies(c *gin.Context) {
	for _, cookie := range []struct{ name, path string }{
		{AccessCookie, "/"},
		{RefreshCookie, "/api/v1/auth"},
		{CSRFCookie, "/"},
	} {
		http.SetCookie(c.Writer, &http.Cookie{
			Name:     cookie.name,
			Value:    "",
			Path:     cookie.path,
			MaxAge:   -1,
			HttpOnly: cookie.name != CSRFCookie,
			Secure:   secureCookie(c),
			SameSite: http.SameSiteLaxMode,
		})
	}
}
