# Omnicast

SaaS social-media automation — upload video, schedule posts, publish lên YouTube / TikTok / Instagram / Facebook từ một nơi.

**Live**: https://omnicast.trunkynw2803.workers.dev

> Proprietary — all rights reserved. Không phải self-hosted product; codebase private.

## Stack

| Tầng | Công nghệ |
|---|---|
| Frontend | React 18 · TypeScript · Vite · Tailwind · TanStack Query · Day.js |
| Backend | Hono trên Cloudflare Workers |
| Database | Cloudflare D1 (SQLite) |
| Queue | Cloudflare Queues + DLQ + cron `*/1 * * * *` |
| Storage | Cloudflare R2 (chưa bật — xem phần Blockers) |
| Auth | JWT + bcrypt · token_version revocation · D1 rate limiting |

## Cấu trúc

```
core/
  web/          # SPA — pages, components, dock nav
  cloudflare/   # worker: routes, repos, cron, queue consumer, migrations
  api/          # legacy Fastify API (không deploy — giữ cho tests/reference)
  worker/       # legacy publishing worker (reference impl cho publisher port)
  packages/
    shared/     # row types dùng chung
scripts/
  backup-db.sh  # wrangler d1 export → backups/
.github/workflows/ci.yml  # typecheck + lint + test + docker build
```

## Dev — commands

**Current stack** (React SPA + Cloudflare Worker — kiến trúc production):

```bash
pnpm install
pnpm dev:stack     # web (vite) + worker (wrangler dev) song song
pnpm dev:web       # chỉ frontend → http://localhost:5188
pnpm dev:cf        # chỉ worker → http://localhost:8787 (serve cả SPA build + API)

pnpm typecheck     # toàn workspace
pnpm lint          # toàn workspace
pnpm test          # toàn workspace (cf + web + legacy)
pnpm test:cf       # chỉ Cloudflare backend tests
pnpm test:web      # chỉ frontend tests
pnpm build         # frontend production build → core/web/dist
pnpm deploy:cf     # build web → migrate D1 → wrangler deploy
```

**Legacy stack** (Fastify API + Node worker — chỉ dev/reference, không deploy):

```bash
pnpm legacy:dev        # api + worker + web
pnpm legacy:dev:api    # chỉ Fastify API
pnpm legacy:dev:worker # chỉ Node worker
pnpm legacy:start      # api production mode
pnpm legacy:test       # tests của legacy packages
pnpm legacy:typecheck
```

Docker image (`Dockerfile`, `docker-compose.yml`) build legacy stack —
dùng cho local/self-host demo, không phải production target.

## Routes (SPA)

```
/dashboard /library /posts/new /posts/calendar /posts/pipeline /posts/history
/accounts /analytics /settings
Legacy redirects: /upload /schedule /calendar /pipeline /history → /posts/*
```

## API chính

`POST /auth/register` `POST /auth/login` (rate-limited) · `GET/PATCH/DELETE /auth/me`
`POST /auth/change-password` (revokes old tokens) · `POST /auth/logout-all`
`GET/POST /schedule` · `GET/PATCH/DELETE /schedule/:id` · `POST /schedule/:id/retry`
`GET /schedule?status&account_id&from&to&q` · `GET /videos` · `GET /history`
`GET /dashboard/counts` · `GET /analytics?account_id&from&to` · `GET /quota` (global + `mine`)
`GET /health` (DB ping + worker heartbeat)

## Blockers (cần thao tác Cloudflare/developer console)

- **R2 billing** — chưa enable → `POST /videos` + publish trả `503 storage_not_configured`
- **TikTok credentials** — `TIKTOK_CLIENT_KEY/SECRET` (dev app + Content Posting review)
- **Meta credentials** — `META_APP_ID/SECRET` (Business app + Advanced Access)

## Production readiness checklist

**Infra (Cloudflare dashboard — không API được):**
- [ ] R2: enable → `wrangler r2 bucket create social-auto-videos` → uncomment `[[r2_buckets]]` trong wrangler.toml → deploy
- [x] D1 `social-auto-db` + migrations (0001–0009) applied
- [x] Queue `omnicast-publish` + DLQ `omnicast-publish-dlq` + cron `*/1 * * * *`
- [x] Secrets đã set: `TOKEN_ENCRYPTION_KEY` `JWT_SECRET` `GOOGLE_CLIENT_ID/SECRET` `TIKTOK_CLIENT_KEY/SECRET` `META_APP_ID/SECRET/CONFIG_ID`

**OAuth apps:**
- [x] Google OAuth — redirect `…/auth/callback` (đang Testing mode — 4 channels connected)
- [x] TikTok Login Kit — redirect `…/auth/tiktok/callback` (sandbox — 1 account connected)
- [x] Meta app — config `1156771163356395`, redirect `…/auth/meta/callback` (dev mode — FB Page connected; IG cần Business account link Page)
- [ ] Google verification (sensitive scopes → public users)
- [ ] TikTok Content Posting review (→ đổi `SELF_ONLY` → `PUBLIC_TO_EVERYONE`)
- [ ] Meta App Review cho `pages_manage_posts` + `instagram_content_publish`

**Code-level verified:**
- Upload: streaming tee → R2 + sha256 dedupe + magic-byte sniff + quota + cleanup
- Publish: atomic claim → queue → per-platform resumable upload → external_id dedupe → bounded retry → DLQ → dead; crashed jobs reconcile sau 10 phút
- Errors: `token_expired / invalid_video / missing_permission / rate_limited / duplicate / transient` — retry chỉ cho retryable
- Tokens: AES-256-GCM at rest, refresh server-side, không bao giờ xuất client

Chi tiết tính năng: [FEATURES.md](FEATURES.md)
