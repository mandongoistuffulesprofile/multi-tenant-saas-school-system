# Go live with the first two schools

This is the short path from a purchased domain to two real schools signing in.
It assumes the stack in `infrastructure/docker/docker-compose.prod.yml`.

Read it top to bottom. Each step names what to check before you move on.

## 1. Pick the domain and set DNS

The production domain is `termly.co.ke`. Create these records at the DNS
provider for `termly.co.ke`:

| Type | Name | Value |
| --- | --- | --- |
| A | `@` (termly.co.ke) | the VPS IPv4 address |
| A | `*` (wildcard) | the same IPv4 address |
| A | `app` | the same IPv4 address, or depend on `*` |
| AAAA | `@` and `*` | the VPS IPv6 address, if you use IPv6 |

The wildcard `*` record is what lets any school subdomain resolve without a new
DNS record per school. A school with subdomain `mandongoi` is served from
`mandongoi.termly.co.ke`.

Check it before the deploy:

```bash
dig +short mandongoi.termly.co.ke
dig +short app.termly.co.ke
```

Both must print the VPS address.

## 2. Set the production environment

In `infrastructure/docker/.env.prod` (0600, never committed):

```bash
DOMAIN=app.termly.co.ke           # the platform's own address
PLATFORM_DOMAIN=termly.co.ke      # the domain schools hang off
CORS_ALLOWED_ORIGIN=https://app.termly.co.ke
BILLING_CONTACT_EMAIL=<the address schools write to for renewals>
BILLING_CONTACT_PHONE=<the number schools call for renewals>
```

`PLATFORM_DOMAIN` is inlined into the SPA when the `web` image is built, so it
must be set before `docker compose build`. If it is missing, the build stops and
names it.

TLS: stock Caddy cannot issue one certificate for `*.termly.co.ke`. Either add
each school host to the site address in `infrastructure/docker/Caddyfile`

```
{$DOMAIN}, mandongoi.{$PLATFORM_DOMAIN}, kitui-central.{$PLATFORM_DOMAIN} {
```

and pass `PLATFORM_DOMAIN` to the `caddy` service environment, or use a Caddy
build with the DNS provider module and wildcard DNS-01. See `docs/INFRA.md`,
section "School subdomains".

## 3. Bring the stack up

```bash
cd infrastructure/docker
docker compose -f docker-compose.prod.yml --env-file .env.prod build
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d
docker compose -f docker-compose.prod.yml --env-file .env.prod logs -f migrate
```

Checks:

- `migrate` exits 0 after applying every migration.
- `curl -fsS https://app.termly.co.ke/health/ready` answers 200.

## 4. Create the platform operator

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm \
  -e BOOTSTRAP_EMAIL=ops@termly.co.ke \
  -e BOOTSTRAP_PASSWORD='<a strong password>' \
  bootstrap
```

Sign in at `https://app.termly.co.ke`. The operator lands on the platform
console.

## 5. Onboard school 1 and school 2

Each school needs a plan. `plan_code` is required: without it the school has no
subscription, so it can never expire and is never billed.

Get a token, then create each school:

```bash
TOKEN=$(curl -fsS https://app.termly.co.ke/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"identifier":"ops@termly.co.ke","password":"<password>"}' \
  | jq -r .token_pair.access_token)

curl -fsS https://app.termly.co.ke/api/v1/platform/tenants \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{
    "school_name": "Mandongoi Junior School",
    "subdomain": "mandongoi",
    "county": "Kitui",
    "school_type": "PUBLIC",
    "funding_mode": "CAPITATION",
    "admin_full_name": "Mary Muthoni",
    "admin_email": "head@mandongoi.example",
    "admin_phone": "254712345678",
    "plan_code": "STANDARD"
  }'
```

Repeat with the second school's own subdomain, administrator email, phone and
plan. The response carries `temp_password` when you did not send one; give it to
the school administrator and ask them to change it at first sign-in.

Checks after both calls:

```bash
curl -fsS https://app.termly.co.ke/api/v1/platform/tenants \
  -H "Authorization: Bearer $TOKEN" | jq '.[] | {tenant_id, school_name, status}'

curl -fsS https://app.termly.co.ke/api/v1/platform/subscriptions \
  -H "Authorization: Bearer $TOKEN" \
  | jq '.[] | {tenant_id, status, ends_at}'
```

Each school must appear once, `ACTIVE`, with `ends_at` about 30 days out.

## 6. Check a school can use its own address

Open `https://mandongoi.termly.co.ke`.

- The sign-in screen shows "School code: mandongoi" and the field is filled.
- The school administrator signs in with the email and temporary password.
- The administrator sees only their own school, their own learners (none yet)
  and their billing page at `/billing`, which shows the plan, the due date and
  the renewal contact.

If the address does not load, TLS is the cause, not the app: see step 2.

## 7. What is not covered here

- **Email and SMS** need SMTP and SMS provider credentials. Without them
  reminders are collected but not delivered, and the log says so.
- **M-Pesa** needs a school's own Daraja shortcode, passkey and keys. Until then
  STK pushes are not sent and callbacks are logged as unverified.
- **Backups** need `BACKUP_S3` and the AWS keys; see `docs/INFRA.md`.
- **Wildcard TLS** needs the DNS-01 setup described in step 2.
