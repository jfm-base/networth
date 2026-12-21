# Net Worth

A personal net worth and investment tracker, built as an installable web app (PWA) for iPhone.
You enter balances yourself; nothing links to banks or brokerages.

## Features

- **Accounts**: cash (checking, savings, money market), investments (brokerage, IRA, 401(k), 529, HSA…),
  property, credit cards and loans. Liabilities subtract from net worth.
- **History**: every balance update, holding change and price refresh is saved as a dated snapshot
  (one per account per day). Charts for 1M / 3M / 6M / YTD / 1Y / All are drawn from these snapshots.
  You can backfill past balances from old statements.
- **Holdings**: ticker + shares, with automatic prices from Finnhub (free key), or manual prices for
  funds with no public quote (common in 401(k)s). Optional cost basis for gain/loss.
- **Asset allocation** (investment accounts only): equities, fixed income, cash and alternatives.
  A holding can be split by percent (e.g. a target-date fund at 90/10).
- **Backup**: automatic backups to a private GitHub repository (see below), plus versioned JSON
  export/restore and a CSV of all history for spreadsheets.
- **Multiple currencies**: each account (and, if needed, each holding) has its own currency. Totals,
  charts and allocation are shown in a reporting currency you can change at any time. History is
  converted at each day's exchange rate (ECB reference rates via the free Frankfurter API, cached
  on the device). Numbers and dates follow the device locale, or a format chosen in Settings, and
  amounts can be typed as `1,234.56` or `1.234,56`.
- Dark mode, a "hide amounts" privacy toggle, and offline support.

## Data and privacy

All data is stored on the device in IndexedDB; the app has no server of its own. If you turn on
GitHub backup, copies go to your own private repository. The Finnhub key and GitHub token are stored
locally and never included in backups. Deleting the Home Screen app deletes its local data, so keep a
backup (GitHub, or Settings → Export file → save to iCloud Drive).

## Automatic GitHub backup

Settings → Backup → Automatic GitHub backup. You need:

1. A **private** repository (e.g. `networth-backups`). The app refuses to write to a public one.
2. A fine-grained personal access token (github.com/settings/personal-access-tokens/new) with
   **Only select repositories** → that repo, and **Repository permissions → Contents: Read and write**.

The app writes `backups/YYYY-MM-DD.json` on launch, about 20 seconds after each change and when it
goes to the background, but only when data actually changed. Same-day saves overwrite that day's file;
the repo's commit history keeps every version. Restore any day from the app (Settings → Restore…).
An empty app (e.g. after "Erase all data") is never backed up automatically, so it can't overwrite a
real backup. The token is stored only on the device and is never included in exported files.

## Develop

```bash
npm install
npm run dev        # local dev server
npm test           # core calculation tests
npm run build      # production build in dist/
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/deploy.yml`.

## Structure

```
src/core/    Pure TypeScript, no UI: data model, snapshot history, net worth and allocation math,
             currency conversion (fx.ts), price fetching, backup format, sample data.
             Covered by tests (*.test.ts).
src/state/   Zustand store persisted to IndexedDB; every mutation records today's snapshot.
src/ui/      React screens, forms and SVG charts.
```

### Porting to a native app later

- **Capacitor** can wrap this app as-is into an iOS app (needs Xcode or a cloud build).
- **Native Swift**: `src/core/types.ts` is the data model and `src/core/io.ts` defines the
  versioned backup format (`schemaVersion`, now 2: v1 files are read as all-USD), so a Swift app can import an exported backup with full history.
  The fixture in `src/core/calc.test.ts` has known answers a port should reproduce exactly.
