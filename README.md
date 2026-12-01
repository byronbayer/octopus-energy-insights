# Octopus Energy Insights

A dashboard for Octopus Energy smart meter data. It shows half-hourly usage, unit rates and cost for electricity and gas, with optional Gemini AI insights.

## Run locally

Requires Node.js 20 or later.

1. Install dependencies: `npm install`
2. Optional: to get AI insights, create `.env.local` with your Gemini API key:
   ```
   GEMINI_API_KEY=your-key
   ```
3. Start the dev server: `npm run dev`, then open http://localhost:5173
4. Enter your Octopus API key from the [developer dashboard](https://octopus.energy/dashboard/developer/).

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server on port 5173 (add `-- --host` to open it to your network) |
| `npm run build` | Production build into `dist/` |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | TypeScript check |

## Structure

```
src/
  api/          Network calls: Octopus REST/GraphQL, Gemini, and loadEnergyData,
                which fetches readings and rates for one view and prices them
  domain/       Pure functions and types: periods, supply points, tariffs,
                pricing, gas units. No React or network code; covered by tests
  hooks/        TanStack Query hooks (caching, refresh, cancelling stale requests)
                and localStorage state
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

- Your Octopus API key is kept in your browser's localStorage.
- `GEMINI_API_KEY` is built into the JavaScript the browser downloads. That's fine for running locally, but don't deploy a build with your key in it. Put the Gemini call behind a small server function first.
