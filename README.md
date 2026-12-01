# Octopus Energy Insights

A self-hosted dashboard for Octopus Energy smart meter data. A small server downloads your half-hourly usage and unit rates into a SQLite database on a schedule, and serves a password-protected web app that shows usage and cost for electricity and gas, with optional Gemini AI insights. It runs as one Docker container.

## Run with Docker

Requires Docker with Compose.

1. Create a `.env` file next to `docker-compose.yml` (copy `.env.example`) and set the password you will sign in with:
   ```
   APP_PASSWORD=choose-a-long-password
   ```
2. Start it: `docker compose up -d --build`
3. Open `http://<host>:8080` and sign in as `admin` with that password.
4. On the setup screen, enter your Octopus API key from the [developer dashboard](https://octopus.energy/dashboard/developer/). You can also add an account number (otherwise the first account on the key is used) and a Gemini API key for AI insights.

The server then downloads your whole history from Octopus. This can take a few minutes the first time, and the dashboard shows "Downloading your history…" until it finishes. After that it syncs every 6 hours, downloading only what is new. **Sync now** in the top bar syncs straight away.

The image is built for amd64 only.

### Settings

These are environment variables. In Docker Compose, edit the `environment` section of `docker-compose.yml`.

| Variable | Default | What it does |
| --- | --- | --- |
| `APP_PASSWORD` | none, required | Password for signing in. The server won't start without it. Changing it signs everyone out. |
| `APP_USERNAME` | `admin` | Username for signing in. |
| `PORT` | `8080` | Port the server listens on. |
| `DATA_DIR` | `./data` (`/data` in Docker) | Folder for the database, `octopus-insights.db`. Created if missing. |
| `SYNC_INTERVAL_HOURS` | `6` | Hours between background syncs. |
| `TZ` | system | Time zone, for example `Europe/London`. |

### Where your data lives

Everything is in one SQLite database, `octopus-insights.db`, in the data folder. Compose mounts `./data` into the container at `/data`. To back it up, stop the container and copy the `data` folder (or copy it while running, including the `-wal` and `-shm` files next to the database). To move to another machine, put the folder there and start the container.

## Develop

Requires Node.js 26 or later (the server uses the built-in `node:sqlite`).

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and set `APP_PASSWORD`.
3. Start the server and the web app together: `npm run dev`, then open http://localhost:5173. The web app proxies `/api` to the server on port 8080.

| Script | What it does |
| --- | --- |
| `npm run dev` | Server (restarts on changes) and web app together |
| `npm run dev:server` | Just the server, reading `.env` if it exists |
| `npm run dev:web` | Just the web app on port 5173 (add `-- --host` to open it to your network) |
| `npm run build` | Production build: web app into `dist/client`, server into `dist/server` |
| `npm start` | Run the production build |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | TypeScript check |

## Structure

```
server/
  index.ts      Starts the server: config, database, scheduler
  app.ts        HTTP routes (JSON API under /api), sign-in and static files
  auth.ts       Sign-in, session cookie and login rate limit
  sync.ts       Downloads the account, readings and rates from Octopus into the database
  energy.ts     Builds the dashboard data (priced half-hour slots) from the database
  store.ts      Typed database access; db.ts holds the schema
  octopus.ts    Octopus REST/GraphQL calls; gemini.ts is the Gemini call
src/
  api/          Browser calls to the server's /api
  domain/       Pure functions and types: periods, supply points, tariffs,
                pricing, gas units. No React or network code; shared with the server
  hooks/        TanStack Query hooks and localStorage state
  components/   React components; dashboard/ holds the dashboard sections
  ui/           Icons, colours and formatting helpers
```

## How the numbers are worked out

- **24H / 7D / 30D** show the latest 24 hours, 7 days or 30 days of readings available. Smart meter data usually lags by about a day, so this window ends at the newest reading, not at the current time.
- **Cost** uses the tariff each supply point was on at the time of each reading. It covers unit rates only, not standing charges. Where a tariff lists separate Direct Debit prices, those are used.
- **Economy 7** night hours are taken as 00:30 to 07:30 GMT. The real hours depend on your meter and region.
- **Gas** from SMETS2 meters is reported in m³ and converted to kWh with a typical calorific value of 39.5 MJ/m³. If your gas meter is SMETS1 (reports kWh), choose that next to the Gas button.
- **Export meters** (for example, solar export) are left out of the usage totals.

## Security notes

- Everything under `/api` needs the sign-in cookie. Failed sign-ins are limited to 10 per 15 minutes per client address.
- Your Octopus and Gemini API keys are stored **unencrypted** in the SQLite database in the data folder. Anyone who can read that folder can read the keys, so protect it like a password file. The keys are never sent to the browser; the settings screen only shows a masked hint such as `sk_live_…abcd`.
- The server speaks plain HTTP. Keep it on your home network, or put it behind a reverse proxy that provides HTTPS (the session cookie is marked Secure when the proxy sends `X-Forwarded-Proto: https`). Don't expose port 8080 directly to the internet.
- Behind a reverse proxy, all sign-in attempts appear to come from the proxy, so the sign-in limit is shared by everyone.
