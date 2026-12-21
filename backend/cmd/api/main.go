package main

import (
	"log/slog"
	"net/http"
	"os"
)

func main() {
	if err := Run(); err != nil && err != http.ErrServerClosed {
		slog.Error("server_stopped", "error", err)
		os.Exit(1)
	}
}
