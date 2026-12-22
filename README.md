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
  export/restore.
- **Spreadsheet export and import**: one CSV layout for both (see below).
- **Update reminders**: weekly, every 2 weeks, monthly or quarterly, with an in-app banner and,
  optionally, push notifications sent from your backup repository (see below).
- **Multiple currencies**: each account (and, if needed, each holding) has its own currency. Totals,
  charts and allocation are shown in a reporting currency you can change at any time. History is
  converted at each day's exchange rate (ECB reference rates via the free Frankfurter API, cached
  on the device). Numbers and dates follow the device locale, or a format chosen in Settings, and
  amounts can be typed as `1,234.56` or `1.234,56`.
- **Quick update**: one screen per account, prefilled, with "No change" for the ones that didn't move.
  Opens from the reminder notification, the reminder banner, or "Update balances" on Accounts.
- **Target allocation**: set a target mix of equities, fixed income and alternatives (cash is
  left out: it has its own goal). Drift and trades are measured on invested money excluding cash.
  Drift past a ±3/5/10-point band is flagged; "Invest new money" can use cash above your cash goal.
- **Cash goal**: a fixed amount or N months of expenses, counting bank accounts plus the cash part of
  investment accounts (money market funds, cash holdings). Each account can be left out.
- **Contributions vs. growth** (investment accounts): money added or withdrawn is recorded in the
  update screen (suggested from share changes: buying with cash already in the account nets out) or
  on the account page. Investments and each investment account then split every period into money
  put in, accounts added, and market growth, with a Modified Dietz return (annualized past a year),
  and the chart shows a dashed "start value + money put in" line. Changes before tracking began
  (the day this version was first opened) count as growth, and the app says so.
- **Undo** after deleting an account, holding or history entry.
- **Face ID lock** (passkey on the device), locking on launch and after 0/1/5/15 minutes away.
  It's a privacy screen for the app; the data on the phone isn't encrypted by it.
- **Encrypted backups**: with a passphrase set, GitHub backups and exported files are encrypted
  (PBKDF2-SHA256, 600k rounds → AES-256-GCM). Restoring asks for the passphrase if needed.
- **Token expiry warnings**: enter the token's expiry date; the app warns two weeks ahead, and the
  reminder job sends a notification 14 and 3 days before.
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
An empty app (e.g. after "Erase all data" or a reinstall), or one with only sample data, is never
backed up, so it can't overwrite a real backup. Connecting such an app (e.g. with a new token after
reinstalling) opens the list of backups to restore instead; the newest is pre-selected. Renewing the
token in an app that still has its data backs it up and offers "Restore…" in case you want an older one. The token is stored only on the device and is never included in exported files.

## Retirement readiness

The Retirement tab (sunrise icon) projects your investments to retirement and beyond, in today's money:

- **Plan:** birth year, retirement age, plan-to age, expected growth (before inflation), inflation, and a
  ± range for pessimistic/optimistic growth. Ready means reaching a target: yearly spending ÷ withdrawal
  rate (less Social Security, plus the years before it starts), or a fixed nest-egg amount.
- **Social Security:** toggle on and enter the monthly benefit (today's US dollars) and start age.
- **Yearly savings:** an amount, or a % of gross income, optionally rising each year, split across
  taxable, tax-deferred and tax-free accounts. Savings stop at retirement.
- **Taxes:** tax-deferred (Traditional IRA/401(k)) withdrawals lose the rate you set; taxable accounts a
  lower rate; Roth/HSA count in full. All targets and projections are after these taxes.
- **Tax buckets:** how much sits in each bucket and each bucket's asset mix. Every investment and savings
  account can be included or left out and moved to another bucket.

It shows % funded, the age you could retire, the extra yearly savings needed to retire at your chosen age,
and how long the money lasts under each growth rate. It's a simple constant-return model, not advice.
The plan is saved with your data and backups.

## Year in review

At the bottom of the Accounts screen (last year's during January). For any year with data: net worth
from Jan 1 to Dec 31 (or today), assets and debts, investments split into money put in and market growth
with the year's return, highlights (high point, biggest gain and fall, debt paid down, new accounts),
allocation at the start vs. the end, and each account's change. **Share as image** makes a summary
picture; with hide amounts on, it shows percentages only.

## Stale accounts

Accounts you haven't entered or confirmed in 60 days (change it in Settings → Reminders, or turn it off)
are marked on the Accounts screen, with a banner that opens the update flow for just those accounts.
Automatic price refreshes don't count as an update, since share counts can change too.

## Appearance

Settings → Appearance: System (follows the iPhone), Light or Dark.

## Sync between devices

With GitHub backup connected, the app also keeps `sync/data.json` in the backup repository up to date
(encrypted when a backup passphrase is set). Connect the app on another device (e.g. a computer) to the
same repository and it downloads your data; from then on each device pulls changes when opened, every
minute while open and before every backup, and pushes its own changes.

- Writes use GitHub's file version (sha), so two devices can never overwrite each other: the second one
  re-reads, merges and saves again.
- Merging is per record, and per field for accounts and holdings (new shares on one device and a new
  price on the other both survive). A change made on only one device always survives; if both changed
  the same value, the more recent edit wins (each device records when it changed each record, also
  while offline), and an edit beats a deletion.
- Offline (e.g. on a flight) the app keeps working; changes wait on the device and merge on reconnect.
- An empty app never wipes the others. "Erase all data" turns sync off on that device.
- The first sync on a device that already has different data of its own asks whether to use GitHub's
  data, combine both, or keep this device's.
- Per-device settings (tokens, keys, passphrase, Face ID lock, notifications, theme, hide amounts) and
  sample data are not synced. Daily backups in `backups/` keep the full history.

## Spreadsheet export and import

Settings → Spreadsheet. **Current holdings** exports today's state, **Full history** every recorded
day, and **Template** a filled-in example. All three use the same columns, and the same layout
imports back in (save as CSV from Numbers, Excel or Google Sheets):

| Column | Meaning |
|---|---|
| Date | `YYYY-MM-DD` or `DD.MM.YYYY` |
| Account, Institution | Rows go to the account with this name and institution; it is created if new |
| Account Type | Cash, Investment, Property, Credit Card or Loan (new accounts only) |
| Account Kind | e.g. Checking, Roth IRA, Mortgage (new accounts only) |
| Account Currency | e.g. EUR; must match an existing account's currency |
| Symbol, Holding | Ticker and/or name. Leave both empty for a balance (or an account's total) |
| Shares, Price | For holdings. Price is in Price Currency |
| Price Currency | If a holding is priced in another currency than the account (e.g. a USD ETF in a EUR account) |
| Value | The balance; for holdings it is Shares × Price (or used as the value if Shares/Price are empty) |
| Cost Basis | Optional |
| Equities %, Fixed Income %, Cash %, Alternatives % | Optional split; blank keeps the existing one |
| Contribution | Investment accounts: money added (+) or withdrawn (−) on that date, on a row of its own |
| Note | Optional note for a contribution |

Import merges and shows a preview first: each date becomes a history entry (replacing that day's
entry), debts are entered as positive amounts owed, and the newest date in the file sets an investment
account's current holdings (unless the app already has newer data). Semicolon-separated files and
comma decimals (`1.234,56`) are read too. Contributions in the file replace the ones the app has for
that account and date, so importing the same file twice never doubles them. The current-holdings export
has no contributions; the full history includes them all. If anything in the file can't be read, nothing is imported.

## Update reminders

Settings → Reminders sets the schedule (in your time zone). When an update is due, the Accounts screen
shows a banner until you enter a balance, change a holding or import a spreadsheet.

Notifications on the lock screen (iOS 16.4+, Home Screen app only) need GitHub backup to be set up:
a web app can't schedule notifications by itself, so a GitHub Actions job in the private backup
repository sends them.

1. Add [`scripts/reminders.yml`](scripts/reminders.yml) to the backup repository as
   `.github/workflows/reminders.yml` (once).
2. In the app, Settings → Reminders → **Turn on notifications**, then **Send a test**.

The app writes `reminders/config.json` to the backup repository (schedule, this device's push
address and the notification signing keys). The job runs every hour, reads only the `reminders/`
folder, runs `scripts/remind.mjs` from this repository, and records what it sent in
`reminders/state.json`. It uses about 1 Actions minute per hour (≈720 of the 2,000 free minutes a
month for private repositories). If the job is late by more than 12 hours, that reminder is skipped.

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
             Spreadsheet format (sheet.ts), reminder schedule (schedule.ts).
             Covered by tests (*.test.ts).
scripts/     The reminder job's script and workflow for the backup repository.
src/state/   Zustand store persisted to IndexedDB; every mutation records today's snapshot.
src/ui/      React screens, forms and SVG charts.
```

### Porting to a native app later

- **Capacitor** can wrap this app as-is into an iOS app (needs Xcode or a cloud build).
- **Native Swift**: `src/core/types.ts` is the data model and `src/core/io.ts` defines the
  versioned backup format (`schemaVersion`, now 2: v1 files are read as all-USD), so a Swift app can import an exported backup with full history.
  The fixture in `src/core/calc.test.ts` has known answers a port should reproduce exactly.

## Layout

Tap a pane's header to collapse it (remembered per device). Lists are ordered largest amount first.

## Releases

The version from `package.json` and the build's commit are shown at the bottom of Settings.
Bump the version in `package.json` with each release.
