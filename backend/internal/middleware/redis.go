package middleware

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

// RedisClient wraps go-redis with project defaults.
type RedisClient struct {
	*redis.Client
}

// NewRedisClient creates a Redis client with connection pooling and timeout defaults.
func NewRedisClient(url string) (*RedisClient, error) {
	opts, err := redis.ParseURL(url)
	if err != nil {
		return nil, fmt.Errorf("invalid redis url: %w", err)
	}

	if opts.PoolSize == 0 {
		opts.PoolSize = 10
	}
	if opts.PoolTimeout == 0 {
		opts.PoolTimeout = 30 * time.Second
	}
	if opts.DialTimeout == 0 {
		opts.DialTimeout = 3 * time.Second
	}
	if opts.ReadTimeout == 0 {
		opts.ReadTimeout = 3 * time.Second
	}
	if opts.WriteTimeout == 0 {
		opts.WriteTimeout = 3 * time.Second
	}

	client := redis.NewClient(opts)

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := client.Ping(ctx).Err(); err != nil {
		return nil, fmt.Errorf("redis ping failed: %w", err)
	}

	return &RedisClient{Client: client}, nil
}

// Close shuts down the Redis client.
func (r *RedisClient) Close() error {
	return r.Client.Close()
}

// RedisRateLimiter is a Redis-backed fixed-window rate limiter.
//
// The failure mode is part of the limiter, not of each caller:
//
//   - FAIL CLOSED (deny when Redis is unreachable) is for unauthenticated
//     surfaces — sign-in, OTP, password reset, public document verification.
//     There an outage must never become a bypass.
//   - FAIL OPEN (allow when Redis is unreachable) is for traffic that already
//     carried a verified JWT. The request is authorised either way; a Redis
//     blip should cost rate-limit protection for a few seconds, not lock every
//     school out of the product mid-term.
type RedisRateLimiter struct {
	client    *redis.Client
	keyPrefix string
	limit     int
	window    time.Duration
	failOpen  bool
}

// NewRedisRateLimiter creates a fail-closed limiter.
func NewRedisRateLimiter(client *redis.Client, keyPrefix string, limit int, window time.Duration) *RedisRateLimiter {
	return &RedisRateLimiter{
		client:    client,
		keyPrefix: keyPrefix,
		limit:     limit,
		window:    window,
	}
}

// NewFailOpenRateLimiter creates a limiter that allows traffic when Redis is
// unreachable. Only use it behind authentication.
func NewFailOpenRateLimiter(client *redis.Client, keyPrefix string, limit int, window time.Duration) *RedisRateLimiter {
	rl := NewRedisRateLimiter(client, keyPrefix, limit, window)
	rl.failOpen = true
	return rl
}

// RateLimitResult is the outcome of one check.
type RateLimitResult struct {
	Allowed    bool
	Remaining  int
	RetryAfter time.Duration
	// Degraded reports that Redis could not be consulted, so Allowed reflects
	// the limiter's failure mode rather than a counted window.
	Degraded bool
}

// Limit returns the number of requests allowed per window.
func (rl *RedisRateLimiter) Limit() int { return rl.limit }

// Check counts this request and reports whether it may proceed.
func (rl *RedisRateLimiter) Check(ctx context.Context, key string) RateLimitResult {
	fullKey := rl.keyPrefix + ":" + key
	ttlMs := int64(rl.window.Milliseconds())

	// PEXPIRE, not EXPIRE: the argument is in milliseconds. The previous
	// version passed the millisecond count to EXPIRE, which reads seconds, so a
	// "one minute" window actually lasted 60000 seconds (about 16.7 hours) and
	// a school ran out of its allowance before lunch.
	script := redis.NewScript(`
		local count = redis.call('INCR', KEYS[1])
		if count == 1 then
			redis.call('PEXPIRE', KEYS[1], ARGV[1])
		end
		return count
	`)

	count, err := script.Run(ctx, rl.client, []string{fullKey}, ttlMs).Int64()
	if err != nil {
		if rl.failOpen {
			return RateLimitResult{Allowed: true, Remaining: -1, Degraded: true}
		}
		return RateLimitResult{Allowed: false, Remaining: 0, RetryAfter: rl.window, Degraded: true}
	}

	if count > int64(rl.limit) {
		ttl := rl.window
		// PTTL, not TTL: PTTL returns a Duration, TTL returns whole seconds,
		// which would have been misread as nanoseconds.
		if remaining, err := rl.client.PTTL(ctx, fullKey).Result(); err == nil && remaining > 0 {
			ttl = remaining
		}
		return RateLimitResult{Allowed: false, Remaining: 0, RetryAfter: ttl}
	}

	remaining := rl.limit - int(count)
	if remaining < 0 {
		remaining = 0
	}
	return RateLimitResult{Allowed: true, Remaining: remaining}
}

// Allow keeps the original boolean contract. Fail-closed limiters therefore
// keep denying on error, and callers that only care about go/no-go can stay as
// they are. Prefer Check when the remaining count matters.
func (rl *RedisRateLimiter) Allow(ctx context.Context, key string) (bool, int64) {
	result := rl.Check(ctx, key)
	if result.Allowed {
		return true, 0
	}
	return false, result.RetryAfter.Milliseconds()
}

// Reset clears the counter for a key (used after successful login).
func (rl *RedisRateLimiter) Reset(ctx context.Context, key string) {
	_ = rl.client.Del(ctx, rl.keyPrefix+":"+key).Err()
}

// Limit binds a limiter to the request attribute it counts on. Several limits
// can be enforced for one request — a per-user allowance under a per-tenant
// ceiling, for example.
type Limit struct {
	// Name appears in headers and error bodies so an operator can tell which
	// limit rejected the request.
	Name    string
	Limiter *RedisRateLimiter
	Key     func(*gin.Context) string
}

// RedisRateLimitsMiddleware enforces every limit, in order, before running the
// rest of the chain. It evaluates them itself rather than delegating to other
// middleware, because nesting c.Next() calls would run handlers before a later
// limit had decided.
func RedisRateLimitsMiddleware(limits ...Limit) gin.HandlerFunc {
	return func(c *gin.Context) {
		if len(limits) == 0 {
			c.Next()
			return
		}

		// The first limit is the tightest, so its budget is the honest number
		// to publish.
		c.Header("X-RateLimit-Limit", fmt.Sprintf("%d", limits[0].Limiter.Limit()))

		for _, limit := range limits {
			result := limit.Limiter.Check(c.Request.Context(), limit.Key(c))

			if result.Degraded {
				// Redis was unreachable; the limiter's failure mode decided.
				c.Header("X-RateLimit-Degraded", "1")
			} else {
				c.Header("X-RateLimit-Remaining", fmt.Sprintf("%d", result.Remaining))
			}

			if !result.Allowed {
				c.Header("X-RateLimit-Scope", limit.Name)
				retryAfter := int64(result.RetryAfter / time.Second)
				if retryAfter < 1 {
					retryAfter = 1
				}
				c.Header("Retry-After", fmt.Sprintf("%d", retryAfter))
				c.JSON(http.StatusTooManyRequests, gin.H{
					"code":       "RATE_LIMITED",
					"message":    "Too many requests, please try again later",
					"scope":      limit.Name,
					"request_id": c.GetString("X-Request-ID"),
				})
				c.Abort()
				return
			}
		}

		c.Next()
	}
}

// RedisRateLimitMiddleware keeps the previous single-limiter signature.
func RedisRateLimitMiddleware(rl *RedisRateLimiter, keyFunc func(*gin.Context) string) gin.HandlerFunc {
	return RedisRateLimitsMiddleware(Limit{Name: "default", Limiter: rl, Key: keyFunc})
}
