# Changelog

All notable changes to Termly are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- `SECURITY.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md` and this changelog.
- CI security job: `govulncheck`, `npm audit`, secret scanning and dependency
  review.
- Dependabot configuration for Go modules, npm, GitHub Actions and Docker.

### Changed

- README rewritten around the product, users, architecture and verified
  production status.
- `docs/PROD_READINESS.md` refreshed to match the current repository.
- Database connection pools set statement and idle-in-transaction timeouts.
- Docker log rotation limits on every production service.
- PostgreSQL tuned for the 10-school single-VPS deployment.

### Removed

- Unused `ENCRYPTION_KEY` configuration. Data at rest relies on host disk
  encryption and encrypted off-host backups.
- Scratch and internal files from the repository root and `backend/`.
