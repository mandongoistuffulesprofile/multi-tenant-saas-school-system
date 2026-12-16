# glibc, not musl: the lockfile's optional native binaries (rollup/esbuild) are
# the linux-x64-gnu builds, which is exactly what the CI frontend job installs
# and builds with. Building this stage on Alpine needed a hand-installed musl
# rollup binary, and that step is what failed every image build until
# 2026-12-06. Only the final image is Alpine; the builder's base size is
# irrelevant to what ships.
FROM node:22.23.4-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
# Registry fetch retries: CI/staging networks are flaky and a single timeout
# should not fail an image build.
RUN npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && (npm ci --no-audit --no-fund || (rm -f package-lock.json && npm install --no-audit --no-fund))
COPY . .
# The platform domain is inlined into the bundle at build time, so it has to be a
# build argument (docker-compose passes PLATFORM_DOMAIN). Without it the screens
# print the fallback domain and every school shows the wrong address.
ARG VITE_PLATFORM_DOMAIN=skulapp.co.ke
ARG VITE_API_BASE=/api/v1
ENV VITE_PLATFORM_DOMAIN=$VITE_PLATFORM_DOMAIN
ENV VITE_API_BASE=$VITE_API_BASE
RUN npm run build

# nginx-mod-http-brotli serves the precompressed .br/.gz variants Vite emits,
# skipping per-request CPU on every response.
FROM nginx:1.27-alpine
# The published tags freeze Alpine's package snapshot, and the image scan found
# 80 fixable advisories (3 critical) in it: curl, busybox, c-ares, brotli. Take
# the repository's patched builds at build time instead of shipping the snapshot.
# The nginx version stays 1.27 so the brotli module keeps matching its ABI.
RUN apk --no-cache upgrade \
 && apk --no-cache add nginx-mod-http-brotli
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80