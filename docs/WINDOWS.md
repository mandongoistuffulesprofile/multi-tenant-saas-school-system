# Run Termly on a fresh Windows PC

This guide starts from a clean Windows 10 or 11 machine (64-bit). It covers
what to install, how to clone the code, and how to start the full stack. All
commands are PowerShell unless a step says otherwise.

Production runs on a Linux VPS (see the README). Windows is for development,
testing and demos.

## 1. Install the tools

Install these in order. Use the default options unless a step says otherwise.

| Tool | Version | Where to get it | Why |
| --- | --- | --- | --- |
| Git for Windows | current | <https://git-scm.com/download/win> | Clone the code. |
| Node.js LTS | 22.23.4 or newer 22.x | <https://nodejs.org/en/download> | Build and run the SPA. |
| Go | 1.26.12 | <https://go.dev/dl/> | Build and run the API. |
| Docker Desktop | current, WSL 2 backend | <https://www.docker.com/products/docker-desktop/> | Run PostgreSQL 18 and Redis 7. |

After the installers finish, open a **new** PowerShell window so the `PATH`
is refreshed. Check every tool:

```powershell
git --version
node --version
npm --version
go version
docker --version
docker info
```

`docker info` must print server details, not a connection error. Start Docker
Desktop and wait for "Engine running" if it does not.

## 2. Clone the repository

```powershell
cd "$HOME\Documents"
git clone https://github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system.git
cd multi-tenant-saas-school-system
```

Install JavaScript dependencies once, from the repository root:

```powershell
npm ci
```

Do not run `npm install` inside `frontend\`. The single lockfile lives at the
root.

## 3. Start PostgreSQL and Redis

From the repository root:

```powershell
docker compose -f infrastructure\docker\docker-compose.yml up -d postgres redis
docker compose -f infrastructure\docker\docker-compose.yml ps
```

Wait until both `school_postgres` and `school_redis` show `healthy`. These
containers listen on `localhost:5432` and `localhost:6379`. The first run
downloads the images.

## 4. Create the schema and start the API

Open a second PowerShell window in the repository root.

```powershell
cd backend
$env:DATABASE_URL = "postgres://school_admin:dev_secret_password@127.0.0.1:5432/school_system?sslmode=disable"
$env:REDIS_URL = "redis://127.0.0.1:6379/0"
$env:JWT_SIGNING_KEY = "dev-signing-key-change-in-production-min-32-chars"
$env:APP_ENV = "development"

go run ./cmd/migrate -dir ../migrations -seed
go run ./cmd/api
```

The first command applies every migration and loads the demo school (learner
`DEMO-001` and a guardian). The second starts the API on port 8080. Leave this
window open.

Check from a third PowerShell window:

```powershell
Invoke-RestMethod http://localhost:8080/health/ready
```

Expected output contains `status  ready`.

## 5. Create a login

Open a third PowerShell window in the repository root.

```powershell
cd backend
$env:DATABASE_URL = "postgres://school_admin:dev_secret_password@127.0.0.1:5432/school_system?sslmode=disable"
$env:DEV_EMAIL = "admin@demo.test"
$env:DEV_PHONE = "254700000001"
$env:DEV_ROLE = "SCHOOL_ADMIN"
$env:DEV_TENANT = "demo-school"
$env:DEV_PASSWORD = "DemoPassword2026!"
go run ./cmd/devuser
```

- `SCHOOL_ADMIN` signs in to the school app for `demo-school`.
- For the platform console, run it again with
  `$env:DEV_ROLE = "SAAS_ADMIN"` and `$env:DEV_TENANT = "platform-ops"`.
- If you leave `DEV_PASSWORD` unset, the command generates a password and
  prints it once. Passwords must be at least 12 characters.

## 6. Start the web app

In a fourth PowerShell window, from the repository root:

```powershell
cd frontend
$env:VITE_API_BASE = "/api/v1"
npm run dev
```

Open <http://localhost:3000> and sign in with `admin@demo.test` and the
password from step 5. Vite forwards `/api` to the API on port 8080, so no CORS
or extra environment setup is needed.

If PowerShell blocks `npm` with a script execution error, either run the same
command in **Command Prompt** (`cmd.exe`), or allow local scripts once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

## Optional: quick UI preview without a database

If you only need to look at the interface, you can skip Docker and Go. From
the repository root:

```powershell
npm run dev
```

This starts one Node process on <http://localhost:3000> with an in-memory demo
API. It resets when you stop it. It is a preview only, not the real API.

## Optional: run the API in Docker instead of Go

If you prefer not to install Go, Docker Desktop can build and run the API:

```powershell
cd infrastructure\docker
docker compose up -d --build
docker compose run --rm migrate -dir /migrations -seed
docker compose run --rm --entrypoint /bootstrap-admin `
  -e BOOTSTRAP_EMAIL=admin@demo.test `
  -e BOOTSTRAP_PASSWORD="DemoPassword2026!" `
  -e BOOTSTRAP_ROLE=SCHOOL_ADMIN `
  -e BOOTSTRAP_TENANT=demo-school `
  -e BOOTSTRAP_SCHOOL_NAME="Demo School" `
  backend
```

Then start the web app as in step 6. Use `docker compose logs -f api` to watch
the API.

## Run the checks

Backend (from `backend\`):

```powershell
go build ./...
go vet ./...
go test ./...
```

Some backend tests need a migrated database. Point them at the local one:

```powershell
$env:TEST_DATABASE_URL = "postgres://school_admin:dev_secret_password@127.0.0.1:5432/school_system?sslmode=disable"
go test ./...
```

Frontend (from `frontend\`):

```powershell
npx tsc --noEmit
npm test
npm run build
npm run budget
```

The `install_all.sh` and `launch_all.sh` scripts in the repository root are
for Linux, macOS and WSL. On Windows use the steps above, or run those scripts
inside WSL with Docker Desktop integration enabled.

## Stop everything

Press `Ctrl+C` in the API and web windows, then stop the containers:

```powershell
docker compose -f infrastructure\docker\docker-compose.yml stop
```

To remove the local database as well (this deletes all local data):

```powershell
docker compose -f infrastructure\docker\docker-compose.yml down -v
```

## Common problems

| Symptom | Fix |
| --- | --- |
| `go` or `node` is not recognised | Open a new PowerShell window after installing, or add the tool to `PATH`. |
| `docker info` cannot connect | Start Docker Desktop and wait for "Engine running". Enable the WSL 2 backend in its settings. |
| Port 5432, 6379, 8080 or 3000 is already in use | Stop the other program, or change the port. For Postgres, edit the published port in `infrastructure\docker\docker-compose.yml`. |
| Login page loads but sign-in fails | Confirm the API is running (`Invoke-RestMethod http://localhost:8080/health/ready`) and that the login was created in step 5. |
| `npm run dev` in `frontend` shows an API error | Make sure the API window from step 4 is still running on port 8080. The Vite proxy forwards `/api` to it. |
| Database connection refused | Run `docker compose -f infrastructure\docker\docker-compose.yml ps` and wait for `healthy`. |
| PowerShell blocks `npm.ps1` | Use Command Prompt, or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
