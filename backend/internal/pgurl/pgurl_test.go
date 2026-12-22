package pgurl

import "testing"

func TestIsPooled(t *testing.T) {
	tests := []struct {
		dsn  string
		want bool
	}{
		{"postgres://u:p@ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech/db?sslmode=require", true},
		{"postgres://u:p@ep-cool-darkness-123456.us-east-2.aws.neon.tech/db?sslmode=require", false},
		{"postgres://u:p@localhost:5432/db?sslmode=disable", false},
		{"postgres://u:p@db.example.com/db?pgbouncer=true", true},
		{"postgres://u:p@db.example.com/db?pool_mode=transaction", true},
		{"host=localhost user=u dbname=db", false},
		{"not a url", false},
	}
	for _, tc := range tests {
		if got := IsPooled(tc.dsn); got != tc.want {
			t.Errorf("IsPooled(%q) = %v, want %v", tc.dsn, got, tc.want)
		}
	}
}

func TestWithApplicationName(t *testing.T) {
	got := WithApplicationName("postgres://u:p@host-pooler.example.com/db?sslmode=require", "skulapp-api")
	want := "postgres://u:p@host-pooler.example.com/db?application_name=skulapp-api&sslmode=require"
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
	existing := "postgres://u:p@host/db?application_name=custom"
	if got := WithApplicationName(existing, "skulapp-api"); got != existing {
		t.Errorf("existing application_name changed: %q", got)
	}
	if got := WithApplicationName("host=localhost user=u", "skulapp-api"); got != "host=localhost user=u" {
		t.Errorf("keyword DSN changed: %q", got)
	}
}
