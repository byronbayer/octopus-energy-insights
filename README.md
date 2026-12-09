# Octopus Energy Insights

A self-hosted dashboard for Octopus Energy smart meter data. A small server downloads your half-hourly usage, unit rates and standing charges into a SQLite database on a schedule, and serves a password-protected web app that shows usage and cost for electricity and gas. It runs as one Docker container on a computer at home.

- Usage, cost and unit rates by half hour, hour, day, week or month, compared with the previous period or the same period last year.
- Gas and electricity side by side, a month at a time.
- Optional AI insights and recommendations from Claude.
- Optional car charging from a myenergi zappi, including Intelligent Drive Pack pricing.
- Light and dark themes. It follows your device's setting until you pick one with the sun or moon button at the top of the dashboard. The choice is saved in that browser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard.png" alt="The dashboard: usage, spend and car charging tiles above a chart of daily usage, with the car's charging stacked on the rest of the house">
</picture>

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/gas-dark.png">
    <img src="docs/screenshots/gas.png" alt="The gas dashboard: usage, spend and unit rate tiles above a chart of daily gas usage, higher on cold days" width="49%">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/both-dark.png">
    <img src="docs/screenshots/both.png" alt="Both: total, electricity and gas spend tiles above a chart of each month's electricity and gas spend, stacked" width="49%">
  </picture>
</p>

All screenshots use the demo's made-up data (`pnpm demo`; see [Develop](#develop)). The top three follow your own light or dark setting.

## Contents

- [Install](#install)
- [Update](#update)
- [Back up, move or uninstall](#back-up-move-or-uninstall)
- [Settings](#settings)
- [Troubleshooting](#troubleshooting)
- [How the numbers are worked out](#how-the-numbers-are-worked-out)
- [Develop](#develop)
- [Security notes](#security-notes)

## Install

### What you need

- A computer that stays on, such as a home server, a NAS that runs Docker, or a desktop. The dashboard only updates while it is running.
- An Octopus Energy account with a smart meter that sends half-hourly readings.
- Your Octopus API key (step 5 says where to find it).
- Optional: an Anthropic API key, for AI insights.
- Optional: a myenergi zappi and a myenergi API key, for car charging.

### 1. Install Docker

- **Windows or Mac:** install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it. In its settings, turn on **Start Docker Desktop when you sign in**, so the dashboard comes back after a restart.
- **Linux:** install [Docker Engine](https://docs.docker.com/engine/install/) and the Compose plugin, and make sure the Docker service starts at boot.

Check that it works. This should print a version number:

```
docker compose version
```

### 2. Get the code

With Git:

```
git clone https://github.com/byronbayer/octopus-energy-insights.git
cd octopus-energy-insights
```

Or download the ZIP from GitHub (**Code**, then **Download ZIP**), unzip it, and open a terminal in that folder.

### 3. Set your password

Copy the example settings file to `.env`.

PowerShell:

```
Copy-Item .env.example .env
```

macOS or Linux:

```
cp .env.example .env
```

Open `.env` in a text editor and set the password you will sign in with:

```
APP_PASSWORD=choose-a-long-password
```

The server won't start without it.

Then set an encryption key, so the API keys you enter in the app are stored encrypted. It is optional but recommended. Make a random one:

PowerShell:

```
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

macOS or Linux:

```
openssl rand -base64 32
```

Put what it prints in `.env`:

```
ENCRYPTION_KEY=the-text-it-printed
```

Keep a copy of `.env` somewhere safe, such as a password manager. Without the key, the saved API keys can't be read and you would have to enter them again. Your readings aren't affected. Other settings, such as the port and time zone, are in [Settings](#settings).

### 4. Start it

```
docker compose up -d --build
```

The first build takes a few minutes. After that, check that it is running:

```
docker compose ps
```

The container shows as `running`, and after about 30 seconds as `healthy`. It restarts on its own if it stops, and whenever Docker starts.

### 5. Connect Octopus

1. Open http://localhost:8080 on the same computer. From another device on your network, use `http://<computer's IP address>:8080`.
2. Sign in as `admin` with the password from step 3.
3. The **Connect Octopus** screen asks for:
   - **Octopus API Key** (required): sign in to Octopus Energy, then go to [Personal details → API access](https://octopus.energy/dashboard/developer/). It starts with `sk_live_`.
   - **Account number** (optional): shown on your bills and in the Octopus app, such as `A-1234ABCD`. If you leave it blank, the app uses the first account on the key.
   - **Anthropic API Key** (optional): see step 6.
   - **Car charging** (optional): see step 7.
4. Click **Connect & start download**.

   <img src="docs/screenshots/settings.png" alt="The Settings screen, with the Octopus key, account number, Anthropic key and myenergi car charging fields" width="360">

   **Settings** in the top bar opens the same screen later. Saved keys are never shown again; leave a key's box blank to keep it.

The app checks the key with Octopus and starts downloading your whole history. The first download can take a few minutes, and the dashboard shows "Downloading your history…" until it finishes. After that it syncs every 6 hours and downloads only what is new. **Sync now** in the top bar syncs straight away.

Smart meter readings usually reach Octopus about a day late, so the newest data on the dashboard is normally from yesterday.

### 6. Optional: AI insights

1. Create an API key in the [Claude Console](https://platform.claude.com/), under **API keys**. Calls are billed to that Anthropic account.
2. In the app, open **Settings** in the top bar, paste the key into **Anthropic API Key**, and save.

The dashboard then shows a summary, trend and recommendations for the period on screen. Answers are stored, so Claude is only asked again when the readings change. [AI insights](#ai-insights) lists what is sent to Claude.

### 7. Optional: car charging with a myenergi zappi

1. Sign in to your myenergi account at [myaccount.myenergi.com](https://myaccount.myenergi.com/) and open **Products**.
2. Find the gateway your zappi connects through:
   - **With a myenergi hub:** the hub, listed under **Gateway product**, with the zappi under **Connected devices**.
   - **Without a hub (Wi-Fi):** the zappi itself, listed as its own **Gateway product**.
3. On that gateway, click **Advanced...** and generate an API key. Copy it when it is shown.
4. Note that gateway's serial number (**SN**). It must be the serial of the gateway you generated the key for. myenergi rejects a hub's serial with a zappi's key, and the other way round.
5. In the app, open **Settings → Car charging: myenergi zappi** and enter:
   - **Hub serial number:** the gateway's serial from step 4.
   - **Zappi serial number:** leave this blank, unless the hub has more than one zappi.
   - **myenergi API key:** the key from step 3.
6. Save, then click **Sync now**.

The app checks the details with myenergi before saving. The first sync downloads up to 400 days of charging, one request per day, so it takes several minutes. The notice at the top of the dashboard shows which day it has reached. [Car charging](#car-charging) explains how it is shown and priced.

## Update

From the app's folder, get the new code and rebuild:

```
git pull
docker compose up -d --build
```

If you downloaded a ZIP, unzip the new version over the old folder, keeping `.env` and the `data` folder, then run `docker compose up -d --build`.

Your data and settings are kept: they are in the `data` folder, outside the container. Database changes are applied automatically when the new version starts.

On Windows, `./scripts/docker-build.ps1 -Up` (PowerShell 7) does the same rebuild, but runs the type check and tests first. It needs Node.js; see [Develop](#develop).

## Back up, move or uninstall

**Back up:** everything is in one SQLite database, `data/octopus-insights.db`, including your API keys. To back it up while the app is running:

```
docker compose exec octopus-insights node dist/server/backup.js
```

This writes one complete copy to `data/backups`, named by the date and time, for example `octopus-insights-2026-12-03T09-30-00Z.db`. Copy that file somewhere else, such as another drive or cloud storage, and keep `.env` with it: it has the `ENCRYPTION_KEY` the copy's API keys need. To make a scheduled backup, run the same command from Task Scheduler or cron.

Alternatively, stop the app (`docker compose stop`), copy the whole `data` folder, then start it again (`docker compose start`).

**Restore:** stop the app, put the backup in place of `data/octopus-insights.db`, delete `octopus-insights.db-wal` and `octopus-insights.db-shm` next to it if they are there, then start the app. If it says an API key can't be decrypted, set the `ENCRYPTION_KEY` the backup was made with, or enter the keys again in Settings.

**Move to another computer:** install Docker and the code there (steps 1 and 2), copy across `.env` and the `data` folder, then run `docker compose up -d --build`.

**Uninstall:**

```
docker compose down
docker image rm octopus-energy-insights
```

Then delete the folder. This deletes the `data` folder, with your downloaded history and saved API keys. To be thorough, you can also revoke the keys at Octopus, Anthropic and myenergi.

## Settings

These are environment variables. With Docker Compose, the password and encryption key come from `.env`, and the rest are in the `environment` section of `docker-compose.yml`. After a change, run `docker compose up -d` to apply it.

| Variable | Default | What it does |
| --- | --- | --- |
| `APP_PASSWORD` | none, required | Password for signing in. The server won't start without it. Changing it signs everyone out. |
| `ENCRYPTION_KEY` | none | Encrypts the API keys saved in the database (AES-256-GCM). At least 16 characters; [step 3](#3-set-your-password) says how to make one. Keys saved before it was set are encrypted when the app next starts. If it changes or is removed, the saved keys are ignored until it is set back or the keys are entered again. |
| `APP_USERNAME` | `admin` | Username for signing in. |
| `PORT` | `8080` | Port the server listens on inside the container. |
| `DATA_DIR` | `./data` (`/data` in Docker) | Folder for the database, `octopus-insights.db`. Created if missing. |
| `SYNC_INTERVAL_HOURS` | `6` | Hours between background syncs. |
| `TZ` | system | Time zone, for example `Europe/London`. |
| `DEMO` | on | The login page has a **Try the demo** button, which opens a made-up home with a year of electricity, gas and car charging, so people can look around without signing in. It never shows your data. Set `DEMO=false` to remove the button. |

**Use a different port:** in `docker-compose.yml`, change the first number of `"8080:8080"`. For example, `"9000:8080"` serves the app at http://localhost:9000.

API keys aren't environment variables. You enter them in the app, which stores them in the database, encrypted when `ENCRYPTION_KEY` is set.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| `docker compose up` says "Set APP_PASSWORD in .env" | Create `.env` next to `docker-compose.yml` and set `APP_PASSWORD` (step 3). |
| "Port is already allocated" or the page doesn't open | Another program is using port 8080. [Use a different port](#settings). |
| The page doesn't open from another device | Use the computer's IP address, not `localhost`, and allow port 8080 through its firewall. |
| You need to see what the server is doing | Run `docker compose logs -f` (Ctrl+C to stop following). |
| You forgot the password | Set a new `APP_PASSWORD` in `.env`, then run `docker compose up -d`. |
| "The last sync failed" on the dashboard | The message says why. A rejected Octopus key needs a new key in Settings. A network error usually clears on the next sync, or click **Sync now**. |
| The dashboard says "Downloading your history…" for a long time | The first download takes a few minutes, and longer with several years of readings or with car charging. The notice at the top shows progress. |
| Yesterday's readings are missing | Smart meter data usually reaches Octopus about a day late. |
| myenergi rejects the serial number or key | The serial must be the one for the gateway you generated the key for. With a Wi-Fi zappi and no hub, that's the zappi's own serial (step 7). |
| Gas shows "No Data Available" | Your gas meter isn't sending half-hourly readings, and Octopus doesn't hold two of your meter readings for the period. Send Octopus a meter reading; the next sync picks it up. |
| AI insights show an error | Check the Anthropic key in Settings, and that the Anthropic account has credit. |

## How the numbers are worked out

- **24H / 7D / 30D / 90D / 12M** show the latest 24 hours, 7 days, 30 days, 90 days or 12 months of readings available. Smart meter data usually lags by about a day, so this window ends at the newest reading, not at the current time. **Month** and **Range** show a calendar month or dates you pick.
- **Supply points.** Only the meters that were supplying you during the period are shown, so a previous home's meter and address appear only in periods that reach back to when you lived there.
- **Grouping.** The charts and the table group readings to stay readable: half-hourly for up to 2 days, hourly up to 10 days, daily up to 100 days, weekly (Monday to Sunday) up to 2 years, then monthly. Usage and cost are summed in each group, and its unit rate is its cost divided by its usage. The totals at the top are always worked out from the half-hourly readings, so Peak Half Hour is still the busiest half hour. The table shows a day, a week or about a quarter per page, depending on the grouping.
- **Comparisons.** The totals show how they changed against either the previous period of the same length (the previous calendar month or months, when you are viewing whole months) or the same period last year. If the period is still in progress, for example this month, the earlier period is cut to the same number of days. Lower is better for every figure, so a fall shows in green and a rise in red.
- **Daily Average** is the usage and spend divided by the days that have readings, so periods of different lengths compare fairly.
- **Always-on** is a typical quiet half hour of the house (the 10th percentile, leaving out car charging) times 48, as kWh a day. Its watts and yearly cost (at the period's average rate) show what runs all the time, such as fridges, routers and standby. Electricity only.
- **Cost** uses the tariff each supply point was on at the time of each reading. Where a tariff lists separate Direct Debit prices, those are used.
- **Standing charges** are included in the spend, the daily average, the chart and the table (in its own Standing column). Each half hour with a reading carries a 48th of that day's standing charge, so a period is charged for the days it has readings, and a day missing some readings is charged for part of the day. The average unit rate leaves standing charges out, as they aren't charged per kWh. After you update, the next sync downloads standing charges for all your past tariffs.
- **Economy 7** night hours are taken as 00:30 to 07:30 GMT. The real hours depend on your meter and region.
- **Gas** half-hourly readings come in m³ from SMETS2 meters, and are converted to kWh with a typical calorific value of 39.5 MJ/m³, and in kWh from SMETS1 meters. Octopus says which kind each meter is, so the app works this out for each meter by itself. Only if Octopus doesn't say, for a meter that sends half-hourly readings, does a choice of m³ or kWh appear next to the Gas button.
- **Gas meters that don't send half-hourly readings** are worked out from the meter readings Octopus holds: the ones you send in, and those taken when a meter is changed or you switch supplier. The usage between two readings is shared evenly over the half hours between them, then priced and charged standing charges like any other reading. So totals over the time between readings are accurate, but the pattern within it isn't known: a day in the middle of a month shows that month's average. Octopus's estimated readings, and readings it rejected, are left out, because some estimates turn out wrong. A gap is only filled this way when the meter sent no half-hourly readings at all during it, so nothing is counted twice. Peak Half Hour isn't shown for these periods, and a note at the top says where the figures came from.
  - **The chart** has a bar for each gap between readings, labelled with the date the later reading was taken, and its height is all the kWh used since the reading before. Each bar covers its whole gap, even where the gap starts or ends outside the period, so the bars can add up to more than the totals above, which count only the period's share. The unit rate chart shows each gap's average rate.
  - **The table** lists the meter readings instead of daily or weekly totals, newest first: the date, the number on the meter, where the reading came from, and, for each reading used, the days, m³, kWh and spend (standing charges included) since the reading before. Octopus's estimates and rejected readings are listed in grey, so the list matches your Octopus account, but they aren't used.
  - A period in which the meter also sent half-hourly readings is shown by time as usual, as those have a real pattern to show.
- **Export meters** (for example, solar export) are left out of the usage totals.
- **Both** shows gas and electricity together, a calendar month at a time (in UK time). Each fuel is priced exactly as on its own dashboard, standing charges included, then its spend and kWh are added up for each month, so a month's figures there match that month viewed on the fuel's own dashboard. Gas from meter readings counts each month's share of the gaps between readings, as in the totals above. Because it works in whole months, it offers only **12M**, **Month** and **Range**. **12M** is the 12 calendar months up to and including the month of the newest reading of either fuel, so both fuels share the same months even when one of them stops earlier; the arrows step back 12 months at a time. A month in progress shows its days so far.
  - **The totals** are the spend of both fuels and the kWh of both, each fuel's spend and its share, and a monthly average: the spend divided by the months that have readings of either fuel.
  - **The chart** stacks each month's electricity and gas spend. **The table** lists each month's kWh and spend for each fuel and the month's total, with a dash for a fuel that has no readings that month.

![The Daily Totals table: usage, car charging, average unit rate and cost per day, a week per page](docs/screenshots/readings.png)

### Car charging

With a myenergi zappi set up, each sync downloads the zappi's minute-by-minute charging and stores it per half hour. The first sync goes back up to 400 days, one request per day, so it takes noticeably longer than later ones; the dashboard shows which day it has reached. After that, each sync starts at the day the last one reached, so only that day is downloaded again.

- **Usage.** The charts stack the car's charging on top of the rest of the house, and the table gets a Car column. The car's share of a half hour is never more than the meter recorded for it.
- **Tiles.** House Usage is the total less the car's charging, with its own comparison, so you can see whether the house used more or the car did. Car Charging Value is the car's kWh at the unit rate of each half hour: on Drive Pack, what the subscription covered before its fee.
- **Sessions.** A Car Charging table lists each session in the period, newest first: runs of half hours with charging, carrying on across one empty half hour. Times are to the half hour, because that is how the charging is stored. Each session shows what its kWh come to at the unit rate of the time.
- **Intelligent Drive Pack.** On a Drive Pack tariff (one whose code contains `KDP`, such as `E-1R-IOG-KDP-VAR-25-04-10-B`), a monthly subscription pays for the car's charging. So those kWh are left out of the cost, and the spend card shows how many were left out. The subscription fee itself isn't included. On any other tariff, car charging is priced like everything else.
- Octopus doesn't publish which kWh it counted as Drive Pack charging. This app counts everything the zappi recorded, which matched a real monthly bill to within a few pence.
- The myenergi API is unofficial: it was worked out from community libraries and could change without notice.

![A week of hourly usage: overnight car charging stands out above the house's daily pattern](docs/screenshots/week-chart.png)

![The Car Charging table: each session's day, time, duration, kWh, value at the unit rate, and whether Drive Pack paid](docs/screenshots/car-charging.png)

### AI insights

With an Anthropic API key set, the dashboard asks Claude to analyse the period on screen. The server sends the totals (usage, spend and its standing charges, average unit rate, peak half hour, and car charging if any), the period's name, and the readings: each half hour for up to a day, otherwise daily totals. For gas worked out from meter readings, it says the usage was shared evenly between readings, and sends no peak half hour. Nothing identifying is sent, such as your address or account number. Each answer is stored in the database, keyed on the exact question, so reloading the page or viewing the same period again doesn't call Claude again. A new question, and a new call, happens only when the readings in the period change. Stored answers are dropped after 90 days.

![The AI insights panel: Claude's summary, trend and estimated saving, beside a checklist of three recommendations](docs/screenshots/insights.png)

## Develop

Requires Node.js 26 or later (the server uses the built-in `node:sqlite`) and [pnpm](https://pnpm.io/installation) 12. The exact pnpm version is pinned in `package.json`.

1. Install dependencies: `pnpm install`. Only esbuild may run an install script; `pnpm-workspace.yaml` lists it. pnpm stops if a new dependency needs one, and `pnpm approve-builds` adds it to the list.
2. Copy `.env.example` to `.env` and set `APP_PASSWORD`.
3. Start the server and the web app together: `pnpm dev`, then open http://localhost:5173. The web app proxies `/api` to the server on port 8080. If the Docker container already has 8080, run `PORT=8081 pnpm dev` (in PowerShell, `$env:PORT=8081; pnpm dev`) and both move to 8081.

| Script | What it does |
| --- | --- |
| `pnpm dev` | Server (restarts on changes) and web app together |
| `pnpm dev:server` | Just the server, reading `.env` if it exists |
| `pnpm dev:web` | Just the web app on port 5173 (add `--host` to open it to your network) |
| `pnpm build` | Production build: web app into `dist/client`, server into `dist/server` |
| `pnpm start` | Run the production build |
| `pnpm backup` | Back up the database to `data/backups` while the app runs. Add a path, as in `pnpm backup path/to/file.db`, to choose the file |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm typecheck` | TypeScript check |
| `pnpm probe:dispatches` | Read-only check of Octopus smart charging dispatches for your account |
| `pnpm probe:zappi 2026-11` | Read-only check of a month of zappi charging against your meter readings. Needs the `MYENERGI_*` values in `.env` |
| `pnpm demo` | The app on made-up data at http://localhost:8090 (sign in as `admin` / `demo`). Run `pnpm build` first |
| `pnpm screenshots` | Retakes the README screenshots from the demo, in light and (for the top three) dark, and renders the PNG site icons from `public/favicon.svg`. Needs Chrome or Edge, and `pnpm build` first |

### Demo and screenshots

`pnpm demo` runs the app on an in-memory database filled with a year of invented usage, gas and car charging, for a made-up account at a made-up address. It never contacts Octopus, myenergi or Anthropic: syncing does nothing, and AI insights return a fixed example. Open http://localhost:8090 and sign in as `admin` with the password `demo`, or press **Try the demo**. It is a way to try the app without an Octopus account, and it is where the README screenshots come from, so they never show anyone's real data. After changing the UI, run `pnpm build` and `pnpm screenshots` to update them. The dashboard, gas and Both screenshots are also taken in the dark theme, as `*-dark.png`, and the README shows whichever matches the reader's own setting.

### Build the image with checks

`./scripts/docker-build.ps1` (PowerShell 7) runs the type check and tests, then builds the image into your local Docker as `octopus-energy-insights`, tagged with the current commit and `latest`. Nothing is pushed anywhere. `docker compose up -d` then runs that image, or add `-Up` to build and restart the app in one go. Add `-Tag v1.0.0` for your own tag or `-SkipTests` to skip the checks.

The script builds for amd64 (most PCs and servers). `docker compose up -d --build` builds for the computer it runs on instead. Only amd64 has been tested.

### Structure

```
server/
  index.ts      Starts the server: config, database, scheduler
  app.ts        HTTP routes (JSON API under /api), sign-in and static files
  auth.ts       Sign-in, session cookie and login rate limit
  sync.ts       Downloads the account, readings and rates from Octopus, and car charging from myenergi
  energy.ts     Builds the dashboard data (priced slots, grouping, comparisons, charging sessions)
  combined.ts   Builds the "Both" view from energy.ts: each fuel's spend and kWh per calendar month
  demo.ts       The demo: made-up data, and the separate app the login page's Try the demo opens
  store.ts      Typed database access; db.ts holds the schema, migrations and backup
  secrets.ts    Encryption of API keys in the database
  backup.ts     The backup command
  octopus.ts    Octopus REST/GraphQL calls; claude.ts is the Claude call
  myenergi.ts   myenergi (zappi EV charger) calls, for car charging history
scripts/
  docker-build.ps1  Checks, then builds the Docker image (see above)
  probe-*.ts        One-off checks against your accounts
  appDb.ts          Opens your real database read-only, for the probe scripts
  demo.ts           The app on made-up data; screenshots.ts takes the README screenshots from it
  vitest.mjs        Starts Vitest from the real-cased path, for Windows terminals
public/             Site icons, copied into the build as they are
docs/screenshots/   README screenshots; *-dark.png are the dark theme versions
src/
  api/          Browser calls to the server's /api
  domain/       Pure functions and types: periods, grouping, comparisons, supply points,
                tariffs, pricing, charging sessions, gas units and meter readings. No React or network code;
                shared with the server
  hooks/        TanStack Query hooks and localStorage state
  components/   React components; dashboard/ holds the dashboard sections
  ui/           Icons, colours, the light and dark theme, and formatting helpers
```

### How the code works

Read this before changing how data is downloaded, stored or priced. [How the numbers are worked out](#how-the-numbers-are-worked-out) is the specification for the figures, so when a calculation changes, change that section too.

**Syncing.** `runSync` in `server/sync.ts` runs when the server starts, then every `SYNC_INTERVAL_HOURS`, and when you press Sync. Only one runs at a time. It reads the account, then meter readings, then gas meter readings, then prices, then car charging. If one step fails, the error is saved as a warning on that run, with any API key removed, and the other steps carry on.

Each download records how far it has got in the `sync_state` table, and the next sync starts from there:

| Key | What it downloads |
| --- | --- |
| `readings:{supply point}:{meter serial}` | Half-hourly readings, from the start of the first agreement, 90 days per request |
| `rates:{tariff code}` | Unit rates: standard, or day and night for `E-2R-` (Economy 7) tariffs |
| `standing:{tariff code}` | Standing charges. Export tariffs don't have them, so they are skipped |
| `ev:{zappi serial}` | Car charging, one day per request, going back at most 400 days |

- A key shows how far a download has looked, not that it found anything. When a meter has been replaced, or never sent readings, its key is moved up to the newest reading of the meter now in use, so the old meter isn't searched from the beginning on every sync.
- For a tariff still in force, prices are requested up to 48 hours ahead, because Agile prices are published a day in advance. The key only moves up to the present, so later changes to those prices are still downloaded.
- Gas meter readings (the register readings that customers send in) don't use a key. There are only a few a year, so each sync downloads every gas meter's full list through GraphQL and replaces what is stored, which also picks up readings Octopus has since corrected or rejected. The same download records whether each gas meter is SMETS1 or SMETS2 (its `mechanism`), in the `gas_meter_units` setting, which decides the unit of its half-hourly readings.
- A new kind of download needs a new key. Existing installs then download its whole history on their next sync. If a new download reused an old key, those installs would skip the history, because the key says that range is done.
- Octopus's API is at `api.oegb-kraken.energy`. The old `api.octopus.energy` address answers some requests with HTTP 410. Product and price endpoints (`/products/...`) are public and need no API key, which makes them a quick way to check what Octopus returns for a tariff.

**The database.** The server uses SQLite through Node's built-in `node:sqlite`, in `DATA_DIR/octopus-insights.db`, and all its SQL is in `server/store.ts`. Times are stored as milliseconds since 1 January 1970 (UTC). Readings are stored in the meter's own units, so gas in m³ is converted to kWh only when the dashboard is built, and the setting can change without a new download. Prices are stored in pence including VAT: p/kWh for unit rates and p/day for standing charges. Gas meter readings are in `meter_reads`, in m³ (imperial meters are converted when downloaded), with Octopus's source and whether it rejected each one. Which of them count is decided when the dashboard is built (`src/domain/meterReads.ts`), so that rule can change without a new download. The schema is the `MIGRATIONS` list in `server/db.ts`, applied in order and counted with `PRAGMA user_version`. To change the schema, add a new entry at the end. Never edit an entry that has been released, because installs that have already run it won't run it again.

**Pricing in the code.** `buildPricedSlots` in `src/domain/slots.ts` prices each reading with its own supply point's tariff, then adds supply points together for each half hour.

- `cost` is the unit-rate cost only, in pence. `standingCharge` is kept separately, and the spend is `totalSpend()`, the two added together. The average unit rate is `cost` divided by the kWh charged, so it never includes standing charges. `ChartData.cost` is in pounds and is the full spend, standing charges included.
- Optional fields such as `evKwh`, `includedKwh` and `standingCharge` are left out when they would be 0, rather than set to 0. The tests compare whole objects, so a stray `standingCharge: 0` makes them fail.
- Old Octopus tariffs list some prices with no start date. These are stored as starting in 1970.

**AI insights.** Each answer is stored under a SHA-256 of the model, the system prompt and the question (`server/claude.ts`). Any change to the prompt wording, even one word, turns every period into a new question, so the next time each period is viewed is a new, paid call to Claude. Wording that only some periods need, such as the note about gas from meter readings, is added only for those periods, so the others keep their stored answers.

**Light and dark.** The dashboard follows the device's `prefers-color-scheme` until someone picks Light, Dark or Match device from the button in the header (`src/components/ThemeToggle.tsx`). The choice is saved in the browser's localStorage under `octopus_insights_theme`, not on the server, so each device can differ.

- `ThemeProvider` in `src/ui/theme.tsx` puts a `dark` class on `<html>`, and Tailwind's `dark:` variants key off it. A small script in `index.html` does the same before the app loads, so a dark page doesn't flash white. It repeats `resolveTheme`, so change the two together.
- Greys on the dashboard use the `shade-*` colours (`bg-shade-0`, `text-shade-500` and so on), not `slate-*` or `white`. `shade` is a set of CSS variables in `src/index.css`: in light mode it is exactly Tailwind's slate, and in dark mode it runs the other way. A class written with `slate-*` looks the same in both themes, which is right only for things meant to stay dark: the login page, Settings and the AI analyst card.
- Coloured accents (pale tinted fills, dark tinted text) need a `dark:` partner, for example `bg-pink-50 dark:bg-pink-500/15` or `text-pink-600 dark:text-pink-400`. Without one they glare or disappear on a dark page.
- Recharts takes some colours as props rather than classes, so the charts' grid, axis and brush greys come from `CHART_NEUTRALS` for the current theme.
- `pnpm screenshots` takes the README pictures with the device set to light, and the `-dark` ones with it set to dark, so how your computer is set doesn't change them.

**Tests.**

- Domain tests build their data with `src/domain/testData.ts`.
- Server tests use `server/testHelpers.ts`. `newStore()` gives an in-memory database, `stubFetch` replaces `fetch` and records every request, and `storeFlatRate(store, tariff, pencePerKwh, pencePerDay = 0)` adds a flat price. A standing charge of 0 adds none, so tests that aren't about standing charges see no extra field or warning.
- `server/sync.test.ts` has a fake Octopus API. When a change makes the sync call a new Octopus address, the tests fail with "Unexpected request" until the fake answers it.
- Component tests render to a string with `react-dom/server` and check the text.
- Tests and date labels assume UK time. CI runs the type check, tests and build with `TZ=Europe/London`, and pull requests can only merge once that passes.

## Security notes

- Everything under `/api` needs the sign-in cookie, apart from the demo. **Try the demo** gives anyone who can reach the login page a separate demo cookie. Requests with it go to a separate demo app with its own made-up data in memory (`server/demo.ts`), never to your database, and that app refuses changes to settings and syncing. The demo is built the first time someone opens it, and again each day. Set `DEMO=false` to turn it off.
- Failed sign-ins are limited to 10 per 15 minutes per client address.
- Your Octopus, Anthropic and myenergi API keys, and the secret that signs session cookies, are stored in the SQLite database in the data folder. With `ENCRYPTION_KEY` set they are encrypted with AES-256-GCM, using a key derived from it with scrypt, so a copy of the data folder or a backup alone doesn't reveal them. Without it they are **plain text**, and anyone who can read that folder can read the keys. Either way, keep `.env` private: it holds the encryption key. The keys are never sent to the browser; the settings screen only shows a masked hint such as `sk_live_…abcd`.
- The server speaks plain HTTP. Keep it on your home network, or put it behind a reverse proxy that provides HTTPS (the session cookie is marked Secure when the proxy sends `X-Forwarded-Proto: https`). Don't expose port 8080 directly to the internet.
- Behind a reverse proxy, all sign-in attempts appear to come from the proxy, so the sign-in limit is shared by everyone.
