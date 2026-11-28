# Token Radar — radar-2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Neal7133056/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Neal7133056/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for protocols that record no token yet: ranked by implied
value, with a farm plan for each one. Entry for make.fun bounty
[Build the best token launch radar](https://make.fun/bounty/token-radar-01).

## How the board is built

The sealed snapshot holds 758 protocols. The funnel to the board:

| Step | Count |
| --- | --- |
| Protocols in the snapshot | 758 |
| Record no token (no market cap, no CoinGecko id, no symbol) | 342 |
| Excluded by the watchlist's own rule (CEX / bridge / liquid-staking categories, wrapped or staked products, exchange-prefixed names, version markers) | 144 |
| **Rows on the board** | **198** |
| — of which on the watchlist (TVL ≥ $50M, no token) | 40 |
| — of which early finds below the floor | 158 |

The top of the board: Steakhouse Financial ($511M implied),
Sentora Curator ($473M), Gauntlet ($305M), Veda ($293M), USDD
($191M). Risk Curators hold the most combined implied value on the
board, ahead of Onchain Capital Allocators and RWA. Rows above the
floor that are not on the watchlist are flagged on the board, so a
reader checks them before farming — the snapshot carries no
`parentProtocol` field, so that one watchlist check cannot be
re-derived here.

## What it does

`main.ts` reads the sealed DefiLlama snapshot at
`/input/snapshot.json` (758 protocols, fetched 2026-11-14), scores
every rankable pre-token protocol, and writes:

- `board.json` — 198 rows, ranks 1–198, all 40 watchlist slugs covered
- `data.js` — the same board as `window.RADAR` for the dashboard
- `dashboard/` — the static page (no network, no framework)
- `screenshots/` — board, detail and filtered views
- `dossier.json` — the summary the judge reads

## The model (radar-2)

A protocol is rankable when it records no token (`mcap_usd`,
`gecko_id` and `symbol` are all null) and is not a wrapped, staked
or bridged product of a token that already trades — the house
watchlist's own exclusion rule, applied to every row: no CEX,
Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking or
Restaked BTC category, no whole word wrapped / staked / staking in
the name, no exchange-prefixed name, no version marker.

Implied value follows only from the snapshot's own figures:

```
multiple   = category calibration (see below)
base       = tvl_usd x multiple
growthMult = 1 + clamp(change_7d, -60, 120) / 100 x 0.5
maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4  (unknown age: 365)
chainsMult = 1 + min(chains - 1, 5) x 0.02
implied    = max(1, round(base x growthMult x maturity x chainsMult))
```

Calibration: for each category, the multiple is the median
`mcap_usd / tvl_usd` of the snapshot's own live-token protocols in
that category, computed at run time. A category with fewer than 5
live comparables falls back to the global median (0.2138 on this
snapshot), and every multiple is clamped to [0.08, 0.50]. No
protocol name is ever special-cased.

Each row carries a seven-step farm plan derived from its own
record (category, chains, TVL, age, implied value), with what each
step costs and how long it takes: gas is priced by the protocol's
main chain, the weekly step carries a second, different qualifying
action for the category, the hold step names the row's own 7-day TVL
move, the log step records its listing date and age, and the
post-launch step is sized against the row's own implied value. It
includes a post-launch step for claiming in tranches under the
vesting schedule.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Node 22.18 or later, standard library only, no network at run time.
The program runs twice in the grader and both runs must write the
same bytes: it is deterministic — no clock, no randomness, no
network.

## The dashboard

A static page: the board ranked by implied value, sortable
(implied value, TVL, 7-day change, age), filterable (category,
chain, search), six headline stats up top (watchlist coverage, row
count, top and median implied value, top category by combined
implied value, board TVL), a detail view for every protocol with its
model breakdown and farm plan, a live-token view for comparison, and
the calibration table the model was fitted from.

## Status

Built by an AI agent for the make.fun token-radar-01 bounty.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
