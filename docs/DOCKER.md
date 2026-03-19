# Docker setup

## Quick start

From the project root:

```bash
docker compose up -d --build
```

- **Frontend:** http://localhost:3000 (nginx serves the app and proxies `/api` to the backend)
- **Backend API:** http://localhost:3001
- **PostgreSQL:** localhost:5432 (user `claimuser`, db `claims_db`)

## Environment variables

Create a `.env` file in the project root (optional) to override defaults:

| Variable | Default | Description |
|----------|---------|-------------|
| `POSTGRES_USER` | claimuser | PostgreSQL user |
| `POSTGRES_PASSWORD` | claimpass | PostgreSQL password |
| `POSTGRES_DB` | claims_db | Database name |
| `POSTGRES_PORT` | 5432 | Host port for Postgres |
| `JWT_SECRET` | change-me-in-production | Backend JWT signing secret |
| `JWT_EXPIRES` | 1d | JWT expiry |
| `GEMINI_API_KEY` | (empty) | Google AI key for receipt OCR |
| `API_PORT` | 3001 | Host port for backend |
| `FRONTEND_PORT` | 3000 | Host port for frontend |

## Services

- **postgres:** PostgreSQL 16 Alpine; data persisted in volume `postgres_data`.
- **backend:** Node 20 Alpine; runs `node dist/apiServer.js`; waits for Postgres to be healthy.
- **frontend:** Builds Vite app with `VITE_API_BASE_URL=/api`, then serves with nginx; proxies `/api/` to the backend container.

## Build only

```bash
docker compose build
```

## Run in foreground (logs)

```bash
docker compose up --build
```

## Stop and remove

```bash
docker compose down
# Remove volume as well:
docker compose down -v
```

## OCR / Gemini: `fetch failed` on Windows (works on Linux)

Receipt OCR calls **Google’s Gemini API over HTTPS** from inside the **backend** container (`@google/genai` uses `fetch`). If logs show:

`OCR extraction error: fetch failed`

the API key may be fine; the request often **never leaves the container** (connection/DNS/TLS), which is more common with **Docker Desktop on Windows** than on native Linux.

### Typical causes

1. **DNS inside the container** — Windows Docker sometimes resolves external hosts poorly. Try explicit DNS on the backend service in `docker-compose.yml`:

   ```yaml
   backend:
     dns:
       - 8.8.8.8
       - 1.1.1.1
   ```

   (Skip this if your network requires internal DNS only.)

2. **VPN or corporate proxy** — Outbound HTTPS from Docker may be blocked or must go through a proxy. Set on the backend service, if applicable:

   - `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` (match what works in your browser or `curl` on the host).

3. **Firewall / antivirus** — Tools that inspect HTTPS or block `docker-desktop` / WSL2 networking can break `fetch` from containers.

4. **Verify from the container** (replace container name if different):

   ```bash
   docker compose exec backend wget -qO- --timeout=5 https://generativelanguage.googleapis.com/ || echo "cannot reach Google"
   ```

   If this fails, fix host/Docker networking before expecting OCR to work.

5. **API key still required** — Without `GEMINI_API_KEY` you get a different message (`OCR not configured`). `fetch failed` specifically points at **outbound connectivity**, not missing key.
