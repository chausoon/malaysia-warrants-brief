# Malaysia Stock Dashboard + Warrants Brief

Daily-updated static website for the Malaysia Stock Dashboard and CIMB/Macquarie warrants brief.

- `index.html`: full Malaysia Stock Dashboard
- `warrants_filtered.html`: Daily Malaysia Warrants HTML update

## Update Locally

```bash
npm run update
```

The updater fetches current dashboard and warrants data, then rewrites:

- `index.html`
- `warrants_filtered.html`

## Data Sources

- Dashboard index: Yahoo Finance `^KLSE` chart data.
- Stock breadth, top volume, top turnover, sector heatmap and recommendations: TradingView Malaysia Screener.
- News priority: Bursa Malaysia official-related content first. If Bursa official pages trigger Cloudflare verification in an automated environment, the updater uses Google News RSS to index Bursa / FBM KLCI items, with Moomoo and Sin Chew / 星洲财经 as auxiliary references.
- Warrants: MalaysiaWarrants warrant search data.

## Warrants Filters

- Issuers: CIMB, Macquarie
- Type: Call warrants
- Underlying: stocks only
- Moneyness: in the money
- Expiry: more than 30 days from run date
- Warrant bid price: RM0.10 to RM0.15

Premium formula:

```text
((exercise price + ask price * exercise ratio) / underlying price - 1) * 100
```


## Gold Dashboard

- `gold_dashboard.html`: international XAU/USD and Malaysia gold prices from TOMEI, Poh Kong, Wah Chan and Chiang Heng.
- `data/gold_history.json`: rolling 30-day daily history, updated by `npm run update`.
- `scripts/build_gold_dashboard.mjs`: fetches public gold-price pages and builds the Gold Dashboard. Missing source data is marked stale; previous quotes are retained rather than fabricated.
- Local prices are shown separately for 999 and 916 (MYR/gram). Chiang Heng sell/buy rates are kept separate when both are published.


### Gold dashboard reference pricing

The Gold page displays Malaysia 999/916 spot reference prices separately from each jeweller's own sell/buy quotes. The spot reference is sourced from the public HargaEmas API; it is not a jeweller retail quote. Jeweller cards remain independently sourced and must show stale/unavailable status when a merchant site blocks automated retrieval.
