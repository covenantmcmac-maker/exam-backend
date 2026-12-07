# Exam Platform

An exam platform with an Express + MongoDB API (`server.js`, `routes/`, `models/`)
and an Expo app in `mobile/` that ships as an installable PWA, Android, and iOS app.

## Quick start (backend)

```bash
cp .env.example .env   # fill in MONGODB_URI and JWT_SECRET
npm install
npm run dev            # http://localhost:5000
```

Health check: `GET /health` → `{ "status": "ok", "db": "connected" }`.

## API

| Prefix | What it does |
|---|---|
| `/api/auth` | register, login, current user, guest join by access code |
| `/api/questions` | question bank CRUD + bulk import (CSV/Excel/JSON/Word) |
| `/api/exams` | create/publish exams, join by access code, take, stats |
| `/api/attempts` | start, save answers, submit, manual grading |
| `/api/admin` | dashboard stats, user/exam/attempt management |

Roles: `student`, `teacher`, `admin`. Public registration only allows
`student`/`teacher` — admins are created via `POST /api/admin/create-admin`
by an existing admin.

## App

See [`mobile/README.md`](mobile/README.md) for the PWA/mobile app, including
build, deploy (Netlify), and CORS notes.

## Deploy

- **API:** Render (or any Node host) — set `MONGODB_URI`, `JWT_SECRET`, and
  `CORS_ORIGINS` (add your PWA domain) in the host's environment.
- **PWA:** Netlify reads `netlify.toml` at the repo root; no UI config needed.
