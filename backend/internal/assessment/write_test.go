package assessment

import "testing"

func TestSafeEvidenceRef(t *testing.T) {
	tests := []struct {
		ref  string
		want bool
	}{
		{"evidence/123/file.pdf", true},
		{"obs/123/note.txt", true},
		{"https://example.com/file.pdf", false},
		{"//example.com/file.pdf", false},
		{"evidence/../../secret.pdf", false},
		{"", false},
	}
	for _, tt := range tests {
		if got := safeEvidenceRef(tt.ref); got != tt.want {
			t.Fatalf("safeEvidenceRef(%q) = %v, want %v", tt.ref, got, tt.want)
		}
	}
}
