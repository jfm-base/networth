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
- **Backup**: versioned JSON export/restore, and a CSV of all history for spreadsheets.
- Dark mode, a "hide amounts" privacy toggle, and offline support.

## Data and privacy

All data is stored on the device in IndexedDB. There is no server. The Finnhub key is stored
locally and never included in backups. **Export a backup regularly** (Settings → Export backup → save
to Files / iCloud Drive), because deleting the Home Screen app deletes its data.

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
             price fetching, backup format, sample data. Covered by tests (calc.test.ts).
src/state/   Zustand store persisted to IndexedDB; every mutation records today's snapshot.
src/ui/      React screens, forms and SVG charts.
```

### Porting to a native app later

- **Capacitor** can wrap this app as-is into an iOS app (needs Xcode or a cloud build).
- **Native Swift**: `src/core/types.ts` is the data model and `src/core/io.ts` defines the
  versioned backup format (`schemaVersion`), so a Swift app can import an exported backup with full history.
  The fixture in `src/core/calc.test.ts` has known answers a port should reproduce exactly.
