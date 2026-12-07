# Adiba Dashboard System (private)

Total dashboard system source: frontend + backend API (`api/`), database
migrations (`migrations/`), deploy (`deploy/`), tests (`tests/`), worker
(`worker/`) and agent daemon (`agent-daemon/`).

Binary assets (images, fonts, presence media, 3D model) are listed with
SHA-256 in `ASSETS-MANIFEST.json` and preserved on the server during deploy;
they are not stored in this repository.

## Edit flow (Claude Code / Codex / human)

1. Clone this private repository.
2. Read `AGENTS.md` first — architecture, coupling rules and safety limits.
3. Edit, run tests, commit and push to `main` (or a branch + PR).
4. The server-side verify-deploy pipeline detects the new commit, runs the
   secret scan and tests, and only then deploys to the dashboard server with
   healthcheck and rollback on failure.

Secrets never live in this repo. Copy `.env.example` to `.env` locally and
fill values through the secure flow only.
