# Octopus Energy Insights

A self-hosted dashboard for Octopus Energy smart meter data. A small server downloads your half-hourly usage and unit rates into a SQLite database on a schedule, and serves a password-protected web app that shows usage and cost for electricity and gas, with optional AI insights from Claude. It runs as one Docker container.

## Run with Docker

Requires Docker with Compose.

1. Create a `.env` file next to `docker-compose.yml` (copy `.env.example`) and set the password you will sign in with:
   ```
   APP_PASSWORD=choose-a-long-password
   ```
2. Start it: `docker compose up -d --build`
3. Open `http://<host>:8080` and sign in as `admin` with that password.
4. On the setup screen, enter your Octopus API key from the [developer dashboard](https://octopus.energy/dashboard/developer/). You can also add an account number (otherwise the first account on the key is used) and an Anthropic API key (from the [Claude Console](https://platform.claude.com/)) for AI insights.
5. Optional: if you charge an electric car with a myenergi zappi, add its serial number and an API key from myenergi My Account under **Car charging** in Settings. Use the hub's serial number, or the zappi's own if it connects by Wi-Fi without a separate hub. The dashboard then shows when the car charged (see [Car charging](#car-charging)).

The server then downloads your whole history from Octopus. This can take a few minutes the first time, and the dashboard shows "Downloading your history…" until it finishes. After that it syncs every 6 hours, downloading only what is new. **Sync now** in the top bar syncs straight away.

The image is built for amd64 only.

### Build the image with checks

`./scripts/docker-build.ps1` (PowerShell 7) runs the type check and tests, then builds the image into your local Docker as `octopus-energy-insights`, tagged with the current commit and `latest`. Nothing is pushed anywhere. `docker compose up -d` then runs that image, or add `-Up` to build and restart the app in one go. Add `-Tag v1.0.0` for your own tag or `-SkipTests` to skip the checks.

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
3. Start the server and the web app together: `npm run dev`, then open http://localhost:5173. The web app proxies `/api` to the server on port 8080. If the Docker container already has 8080, run `PORT=8081 npm run dev` (in PowerShell, `$env:PORT=8081; npm run dev`) and both move to 8081.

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
  energy.ts     Builds the dashboard data (priced slots, grouping, comparisons) from the database
  store.ts      Typed database access; db.ts holds the schema
  octopus.ts    Octopus REST/GraphQL calls; claude.ts is the Claude call
  myenergi.ts   myenergi (zappi EV charger) calls, for car charging history
scripts/
  probe-*.ts    One-off checks against your accounts (npm run probe:dispatches, npm run probe:zappi)
src/
  api/          Browser calls to the server's /api
  domain/       Pure functions and types: periods, grouping, comparisons,
                supply points, tariffs, pricing, gas units. No React or network code; shared with the server
  hooks/        TanStack Query hooks and localStorage state
  components/   React components; dashboard/ holds the dashboard sections
  ui/           Icons, colours and formatting helpers
```

## How the numbers are worked out

- **24H / 7D / 30D / 90D / 12M** show the latest 24 hours, 7 days, 30 days, 90 days or 12 months of readings available. Smart meter data usually lags by about a day, so this window ends at the newest reading, not at the current time. **Month** and **Range** show a calendar month or dates you pick.
- **Grouping.** The charts and the table group readings to stay readable: half-hourly for up to 2 days, hourly up to 10 days, daily up to 100 days, weekly (Monday to Sunday) up to 2 years, then monthly. Usage and cost are summed in each group, and its unit rate is its cost divided by its usage. The four totals at the top are always worked out from the half-hourly readings, so Peak Half Hour is still the busiest half hour.
- **Comparisons.** The totals show how they changed against either the previous period of the same length (the previous calendar month or months, when you are viewing whole months) or the same period last year. If the period is still in progress, for example this month, the earlier period is cut to the same number of days. Lower is better for every figure, so a fall shows in green and a rise in red.
- **Daily Average** is the usage and spend divided by the days that have readings, so periods of different lengths compare fairly.
- **Always-on** is a typical quiet half hour of the house (the 10th percentile, leaving out car charging) times 48, as kWh a day. Its watts and yearly cost (at the period's average rate) show what runs all the time, such as fridges, routers and standby. Electricity only.
- **Cost** uses the tariff each supply point was on at the time of each reading. It covers unit rates only, not standing charges. Where a tariff lists separate Direct Debit prices, those are used.
- **Economy 7** night hours are taken as 00:30 to 07:30 GMT. The real hours depend on your meter and region.
- **Gas** from SMETS2 meters is reported in m³ and converted to kWh with a typical calorific value of 39.5 MJ/m³. If your gas meter is SMETS1 (reports kWh), choose that next to the Gas button.
- **Export meters** (for example, solar export) are left out of the usage totals.

### Car charging

With a myenergi zappi set up, each sync downloads the zappi's minute-by-minute charging and stores it per half hour. The first sync goes back up to 400 days, one request per day, so it takes noticeably longer than later ones; the dashboard shows which day it has reached. After that, only the last two days are downloaded again.

- **Usage.** The charts stack the car's charging on top of the rest of the house, and the table gets a Car column. The car's share of a half hour is never more than the meter recorded for it.
- **Tiles.** House Usage is the total less the car's charging, with its own comparison, so you can see whether the house used more or the car did. Car Charging Value is the car's kWh at the unit rate of each half hour: on Drive Pack, what the subscription covered before its fee.
- **Sessions.** A Car Charging table lists each session in the period, newest first: runs of half hours with charging, carrying on across one empty half hour. Times are to the half hour, because that is how the charging is stored. Each session shows what its kWh come to at the unit rate of the time.
- **Intelligent Drive Pack.** On a Drive Pack tariff (one whose code contains `KDP`, such as `E-1R-IOG-KDP-VAR-25-04-10-B`), a monthly subscription pays for the car's charging. So those kWh are left out of the cost, and the spend card shows how many were left out. The subscription fee itself isn't included. On any other tariff, car charging is priced like everything else.
- Octopus doesn't publish which kWh it counted as Drive Pack charging. This app counts everything the zappi recorded, which matched a real monthly bill to within a few pence.
- The myenergi API is unofficial: it was worked out from community libraries and could change without notice.

### AI insights

With an Anthropic API key set, the dashboard asks Claude to analyse the period on screen. The server sends the totals (usage, spend, average unit rate, peak half hour, and car charging if any), the period's name, and the readings: each half hour for up to a day, otherwise daily totals. Nothing identifying is sent, such as your address or account number. Each answer is stored in the database, keyed on the exact question, so reloading the page or viewing the same period again doesn't call Claude again. A new question, and a new call, happens only when the readings in the period change. Stored answers are dropped after 90 days.

## Security notes

- Everything under `/api` needs the sign-in cookie. Failed sign-ins are limited to 10 per 15 minutes per client address.
- Your Octopus, Anthropic and myenergi API keys are stored **unencrypted** in the SQLite database in the data folder. Anyone who can read that folder can read the keys, so protect it like a password file. The keys are never sent to the browser; the settings screen only shows a masked hint such as `sk_live_…abcd`.
- The server speaks plain HTTP. Keep it on your home network, or put it behind a reverse proxy that provides HTTPS (the session cookie is marked Secure when the proxy sends `X-Forwarded-Proto: https`). Don't expose port 8080 directly to the internet.
- Behind a reverse proxy, all sign-in attempts appear to come from the proxy, so the sign-in limit is shared by everyone.
