package middleware

import (
	"context"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

// unreachableLimiter points at a closed port so every check fails the way a
// Redis outage does. No server or container is needed: connection refused is
// immediate and deterministic.
func unreachableLimiter(t *testing.T, failOpen bool) *RedisRateLimiter {
	t.Helper()

	client := redis.NewClient(&redis.Options{
		Addr:         "127.0.0.1:1",
		DialTimeout:  50 * time.Millisecond,
		ReadTimeout:  50 * time.Millisecond,
		WriteTimeout: 50 * time.Millisecond,
		MaxRetries:   0,
	})
	t.Cleanup(func() { _ = client.Close() })

	if failOpen {
		return NewFailOpenRateLimiter(client, "test:open", 10, time.Minute)
	}
	return NewRedisRateLimiter(client, "test:closed", 10, time.Minute)
}

func TestFailOpenLimiterAllowsWithoutRedis(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	result := unreachableLimiter(t, true).Check(ctx, "tenant:user")
	if !result.Allowed {
		t.Fatalf("authenticated limiter denied while Redis was unreachable: %+v", result)
	}
	if !result.Degraded {
		t.Fatalf("result should report Degraded when Redis could not be consulted")
	}
}

func TestFailClosedLimiterDeniesWithoutRedis(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	result := unreachableLimiter(t, false).Check(ctx, "203.0.113.7")
	if result.Allowed {
		t.Fatalf("anonymous limiter allowed while Redis was unreachable")
	}
	if !result.Degraded {
		t.Fatalf("result should report Degraded when Redis could not be consulted")
	}
	if result.RetryAfter <= 0 {
		t.Fatalf("denied check should carry a positive RetryAfter, got %v", result.RetryAfter)
	}
}

// Allow is the older boolean contract. Fail-closed callers must keep denying on
// error, and must keep reporting a retry delay in milliseconds.
func TestAllowKeepsFailClosedContract(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	allowed, retryAfterMs := unreachableLimiter(t, false).Allow(ctx, "203.0.113.7")
	if allowed {
		t.Fatalf("Allow allowed a request while Redis was unreachable")
	}
	if retryAfterMs <= 0 {
		t.Fatalf("Allow should report a positive retry delay, got %d", retryAfterMs)
	}
}
