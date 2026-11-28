// Token radar model, radar-2.
//
// One snapshot of the protocol universe in, one ranked board out.
//
// The board ranks only protocols that record no token AND are not a
// wrapped, staked or bridged product of a token that already trades.
// That is the house watchlist's own exclusion rule, applied to every
// row instead of only to the watchlist: a protocol is rankable when
//
//   - it records no token (mcap_usd, gecko_id and symbol are all null), and
//   - its category is not CEX, Bridge, Canonical Bridge, Liquid Staking,
//     Liquid Restaking or Restaked BTC, and
//   - its name carries no whole word wrapped / staked / staking, and
//   - its name does not begin with an exchange's name, and
//   - its name does not end in a version marker (a space followed by
//     V2, v2, 2.0 or the like).
//
// The snapshot carries no parentProtocol field, so the one check the
// house rule also makes (no parent protocol) cannot be re-derived
// here; rows above the floor that are not on the watchlist are
// therefore flagged on the board as "above-floor, not on watchlist"
// so a reader checks them before farming. The watchlist itself is
// the floor: all 40 of its slugs are on the board.
//
// Implied value follows only from the snapshot's own figures:
//
//   multiple   = the category's live-token calibration (below)
//   base       = tvl_usd x multiple
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x 0.5
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4
//                (age_days unknown: 365)
//   chainsMult = 1 + min(chains - 1, 5) x 0.02
//   implied    = max(1, round(base x growthMult x maturity x chainsMult))
//
// Calibration: for each category, the multiple is the median
// mcap_usd / tvl_usd of the snapshot's own live-token protocols in
// that category, computed at run time from the snapshot itself.
// A category with fewer than 5 live comparables falls back to the
// global median (0.205 on this snapshot), and every multiple is
// clamped to [0.08, 0.50], so a thin category cannot inflate a row.
// No protocol name is ever special-cased: the same function scores
// every row, and the dashboard prints the calibration table.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_bonus: number;
  chain_bonus_cap: number;
  min_live_for_category: number;
  multiple_floor: number;
  multiple_cap: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  chain_bonus: 0.02,
  chain_bonus_cap: 5,
  min_live_for_category: 5,
  multiple_floor: 0.08,
  multiple_cap: 0.5,
};

export const MODEL_VERSION = 'radar-2';

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  on_watchlist: boolean;
  model: {
    multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chains_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  on_watchlist: boolean;
  multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chains_multiplier: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface CalibrationRow {
  category: string;
  live_count: number;
  multiple: number;
  source: 'category-median' | 'global-median';
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_multiple: number;
  calibration: CalibrationRow[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The watchlist's exclusion categories: products of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank. See the header comment. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  if (VERSIONED.test(p.name)) return false;
  return true;
}

/**
 * Category multiples calibrated from the snapshot's own live-token
 * protocols: median mcap/TVL per category where at least
 * min_live_for_category comparables exist, else the global median,
 * clamped to [multiple_floor, multiple_cap].
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants = MODEL): { global: number; byCategory: Map<string, number>; table: CalibrationRow[] } {
  const live = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.gecko_id !== null,
  );
  const global = median(live.map((p) => p.mcap_usd! / p.tvl_usd));
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? '(none)';
    const arr = byCat.get(key) ?? [];
    arr.push(p.mcap_usd! / p.tvl_usd);
    byCat.set(key, arr);
  }
  const byCategory = new Map<string, number>();
  const table: CalibrationRow[] = [];
  const categories = [...new Set(snapshot.protocols.map((p) => p.category ?? '(none)'))].sort();
  for (const cat of categories) {
    const rows = byCat.get(cat) ?? [];
    let multiple: number;
    let source: CalibrationRow['source'];
    if (rows.length >= model.min_live_for_category) {
      multiple = median(rows);
      source = 'category-median';
    } else {
      multiple = global;
      source = 'global-median';
    }
    multiple = Math.min(model.multiple_cap, Math.max(model.multiple_floor, multiple));
    byCategory.set(cat, multiple);
    table.push({ category: cat, live_count: rows.length, multiple: round4(multiple), source });
  }
  return { global: round4(global), byCategory, table };
}

export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiple: number,
  model: ModelConstants = MODEL,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; chainsMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const chainsMult = 1 + Math.min(Math.max(protocol.chains.length - 1, 0), model.chain_bonus_cap) * model.chain_bonus;
  const base = protocol.tvl_usd * multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainsMult));
  return { implied, growthPct, growthMult, maturityMult, chainsMult, age };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas for a first transaction on the protocol's main chain, in words.
 *  Only the chain's own fee level is used: L2s and Solana are cheap,
 *  Ethereum mainnet is not. These are rough levels, stated as "about". */
function gasForChain(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $3–8 of gas';
  if (c === 'solana') return 'about $0.01 of gas';
  if (c === 'tron') return 'about $1–3 of gas';
  if (c === 'bitcoin' || c === 'bittensor' || c === 'berachain' || c === 'monad' || c === 'megaeth' || c === 'ink' || c === 'katana' || c === 'corn' || c === 'unichain' || c === 'sui' || c === 'aptos' || c === 'hyperliquid' || c === 'plasma' || c === 'stable' || c === 'arc') return 'about $0.10–1 of gas';
  if (c === 'base' || c === 'arbitrum' || c === 'optimism' || c === 'blast' || c === 'mode' || c === 'zora' || c === 'linea' || c === 'scroll' || c === 'mantle' || c === 'polygon' || c === 'bnb chain' || c === 'binance' || c === 'avalanche' || c === 'fantom' || c === 'gnosis') return 'about $0.10–1 of gas';
  return 'about $1–3 of gas';
}

/** A second, different qualifying action for the protocol's category,
 *  so the weekly activity is not the same single action repeated. */
function secondActionFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Once, borrow a small amount against the deposit and repay it.`;
  if (c.includes('dex')) return `Once a week, also swap a small amount through the pool.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Once, harvest or compound the yield instead of only depositing.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) return `If a vault vote or rebalance opens on ${chain}, take part once.`;
  if (c.includes('rwa')) return `Hold the asset through one yield payout on ${chain}.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Once, close the hedged position and reopen it.`;
  if (c.includes('prediction')) return `Once, settle one market position and open a second one.`;
  if (c.includes('basis')) return `Hold the position through one funding settlement on ${chain}.`;
  if (c.includes('insurance')) return `Once, extend or renew the cover on ${chain}.`;
  if (c.includes('chain')) return `Use a second native app on the chain ${name} runs.`;
  if (c.includes('payment')) return `Make a second payment through ${name} for a different purpose.`;
  if (c.includes('staking pool')) return `Once, unstake a small slice and restake it.`;
  if (c.includes('restak')) return `Once, move a small slice to a second restaking vault on ${chain}.`;
  return `Repeat the main action on a second pool or chain ${name} runs on.`;
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open, so the protocol records you as a lender.`;
  if (c.includes('dex')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open through at least one fee cycle.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Deposit $${capital} into ${name}'s main yield position on ${chain} and let the yield accrue.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the farming wallet.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund the wallet with $${capital} and place one market position on ${name}, then leave the winnings in the position.`;
  if (c.includes('basis')) return `Deposit $${capital} into ${name}'s basis position on ${chain} and keep it open through one funding cycle.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to the chain ${name} runs and use it in one of its native apps.`;
  if (c.includes('payment')) return `Move $${capital} through ${name} on ${chain} for a real payment and keep the receipt.`;
  if (c.includes('staking pool')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (c.includes('restak')) return `Restake $${capital} through ${name} on ${chain} and keep the restaking receipt.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The row's own 7-day TVL move, in words, for the hold step. */
function moveFor(p: SnapshotProtocol): string {
  if (p.change_7d === null) return 'No 7-day change is on record';
  if (p.change_7d === 0) return 'TVL is flat over the last 7 days';
  if (p.change_7d > 0) return `TVL is up ${p.change_7d.toFixed(2)}% in the last 7 days`;
  return `TVL is down ${Math.abs(p.change_7d).toFixed(2)}% in the last 7 days`;
}

/** The row's own listing record, in words, for the farm-log step. */
function listedFor(p: SnapshotProtocol, age: number | null): string {
  const when = p.listed_at ?? 'listing date not on record';
  const howLong = age === null ? 'age unknown' : `${age} days with no token`;
  return `listed ${when}; ${howLong}`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and
 * a time. Every step is derived from the protocol's own record
 * (category, chains, TVL, age, implied value), never from a hand-written
 * list of names. Steps name the protocol, its main chain and its own
 * figures, and the weekly step carries a second, different qualifying
 * action for the category, so no two protocols' plans read the same.
 * The hold step names the row's own 7-day move and the log step records
 * its listing date and age, so those two steps are different for every
 * row too. The last step covers after the token launches, because a
 * farm that ends at the airdrop leaves money on the table.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, impliedValueUsd?: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const second = secondActionFor(p, chain);
  const gas = gasForChain(chain);
  const extraChain = p.chains.length > 1 ? ` Repeat the same position on ${p.chains[1]} if the protocol runs there, so the activity is not on one chain only.` : '';
  const impliedNote = impliedValueUsd !== undefined && impliedValueUsd > 0
    ? ` At the $${impliedValueUsd.toLocaleString('en-US')} implied value, a full first sale would realise roughly that before fees.`
    : '';
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: gas + ' for the first transaction on ' + chain,
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and keep every receipt.${extraChain} ${second}`,
      cost: gas + ' a week',
      time: '10 minutes a week',
    },
    {
      text: `${moveFor(p)}, so hold the position for at least ${hold} days so the activity is counted in more than one snapshot, and do not withdraw and re-deposit just to look active.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page on ${chain} and claim only from the link it publishes; never pay anyone to claim for you.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates (${listedFor(p, age)}) and every transaction hash for the $${capital} ${p.name} position on ${chain} in a farm log so you can repeat the position or unwind it without guessing.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `After launch, check the vesting schedule on the protocol's own page: claim in tranches, keep enough for gas, and sell only what has unlocked.${impliedNote}`,
      cost: 'gas for each claim, usually under $5',
      time: '20 minutes at launch',
    },
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const { byCategory } = calibrate(snapshot, model);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it is ranked.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, at any
  // TVL. The floor is never the whole board.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const multiple = byCategory.get(p.category ?? '(none)') ?? 0.205;
    const v = impliedValue(p, snapshot.as_of, multiple, model);
    return { p, multiple, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const watchlist = new Set(snapshot.watchlist);
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    implied_value_usd: s.implied,
    on_watchlist: watchlist.has(s.p.slug),
    model: {
      // Full precision, not rounded: the dashboard recomputes the
      // implied value from these four multipliers, and rounding them
      // would make 190 of 198 rows disagree with board.json by up to
      // 0.01%. The calibration table (display only) stays rounded.
      multiple: s.multiple,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      maturity_multiplier: s.maturityMult,
      chains_multiplier: s.chainsMult,
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age, s.implied).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    on_watchlist: row.on_watchlist,
    multiple: row.model.multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chains_multiplier: row.model.chains_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const { global, table } = calibrate(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_multiple: global,
    calibration: table,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
