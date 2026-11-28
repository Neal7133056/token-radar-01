/* Token Radar dashboard — reads window.RADAR (data.js beside dashboard/),
   renders the ranked board, filters, a detail panel and the farm plan.
   No network: everything shown comes from that one script. */
(function () {
  'use strict';

  var DATA = window.RADAR || null;
  var root = document.getElementById('rows');
  var detailEl = document.getElementById('detail');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    if (n == null || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function moneyFull(n) {
    if (n == null || !isFinite(n)) return 'n/a';
    return '$' + Math.round(n).toLocaleString('en-US');
  }
  function pct(n) {
    if (n == null || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function ageLabel(d) {
    if (d == null) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + ' yrs';
    return d + ' days';
  }
  function dateLabel(s) { return s || 'not listed'; }

  /* ---- the model, recomputed in the page so the detail can show its parts ----
     radar-2: implied = TVL x category multiple x growth x maturity x chains.
     Constants come from DATA.model when present, else the radar-2 defaults. */
  function modelConsts() {
    var m = (DATA && DATA.model) || {};
    return {
      gw: m.growth_weight == null ? 0.5 : m.growth_weight,
      lo: m.growth_floor == null ? -60 : m.growth_floor,
      hi: m.growth_cap == null ? 120 : m.growth_cap,
      mf: m.maturity_floor == null ? 0.6 : m.maturity_floor,
      mr: m.maturity_range == null ? 0.4 : m.maturity_range,
      md: m.maturity_days == null ? 1095 : m.maturity_days,
      unk: m.unknown_age_days == null ? 365 : m.unknown_age_days,
      cb: m.chain_bonus == null ? 0.02 : m.chain_bonus,
      cbc: m.chain_bonus_cap == null ? 5 : m.chain_bonus_cap
    };
  }
  function chainsMultFor(row, c) {
    if (row.chains_multiplier != null && isFinite(row.chains_multiplier)) return row.chains_multiplier;
    var n = (row.chains || []).length;
    return 1 + Math.min(Math.max(n - 1, 0), c.cbc) * c.cb;
  }
  function calibFor(category) {
    var cal = (DATA && DATA.calibration) || [];
    for (var i = 0; i < cal.length; i++) if (cal[i].category === (category || '(none)')) return cal[i];
    return null;
  }
  function recompute(row) {
    var c = modelConsts();
    var multiple = (row.multiple != null && isFinite(row.multiple)) ? row.multiple
      : (DATA.global_multiple != null ? DATA.global_multiple : 0);
    var growthPct = Math.min(c.hi, Math.max(c.lo, row.change_7d == null ? 0 : row.change_7d));
    var growthMult = 1 + (growthPct / 100) * c.gw;
    var age = row.age_days == null ? c.unk : row.age_days;
    var maturityMult = c.mf + (Math.min(Math.max(age, 0), c.md) / c.md) * c.mr;
    var chainsMult = chainsMultFor(row, c);
    var base = row.tvl_usd * multiple;
    var implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainsMult));
    /* The board stores its multipliers at full precision, so the page
       reproduces the board's number exactly; the 0.1% tolerance below
       is only a safety net for floating-point noise. */
    var relDiff = row.implied_value_usd ? Math.abs(implied - row.implied_value_usd) / row.implied_value_usd : 1;
    return { base: base, multiple: multiple, growthPct: growthPct, growthMult: growthMult,
      maturityMult: maturityMult, chainsMult: chainsMult, implied: implied, relDiff: relDiff,
      dispGrowth: (row.growth_multiplier != null ? row.growth_multiplier : growthMult),
      dispMaturity: (row.maturity_multiplier != null ? row.maturity_multiplier : maturityMult),
      dispChains: (row.chains_multiplier != null ? row.chains_multiplier : chainsMult),
      ageForModel: age, unknownAge: row.age_days == null, consts: c };
  }

  /* ---- farm plan: carried in data.js (rows[i].farm_steps, strings written by
     the entry program from board.json). A board.json farm step is one string
     "action. Cost: … Time: …" — split it back apart for display. ---- */
  function splitStep(s) {
    var cost = '', time = '', text = String(s || '');
    var ci = text.indexOf(' Cost: ');
    if (ci >= 0) { cost = text.slice(ci + 7); text = text.slice(0, ci); }
    var ti = cost.indexOf(' Time: ');
    if (ti >= 0) { time = cost.slice(ti + 7).replace(/\.$/, ''); cost = cost.slice(0, ti).replace(/\.$/, ''); }
    return { text: text, cost: cost, time: time };
  }
  /* Farm steps, or null when this data file does not carry them yet. */
  function farmPlan(row) {
    if (Array.isArray(row.farm_steps) && row.farm_steps.length) return row.farm_steps.map(splitStep);
    return null;
  }

  /* ---- state, filtering, sorting ---- */
  var state = { q: '', cat: 'all', chain: 'all', sort: 'implied', dir: -1, tab: 'pre', sel: null };
  function bySlug(slug) {
    return (DATA.rows || []).filter(function (r) { return r.slug === slug; })[0] || null;
  }
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return (DATA.rows || []).filter(function (r) {
      if (state.cat !== 'all' && (r.category || 'Other') !== state.cat) return false;
      if (state.chain !== 'all' && !(r.chains || []).some(function (c) { return c === state.chain; })) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase().indexOf(q) >= 0;
    });
  }
  function sortValue(r, key) {
    if (key === 'tvl') return r.tvl_usd;
    if (key === 'growth') return r.change_7d == null ? -Infinity : r.change_7d;
    if (key === 'age') return r.age_days == null ? -1 : r.age_days;
    return r.implied_value_usd;
  }
  function sortedRows(list) {
    return list.slice().sort(function (a, b) {
      var av = sortValue(a, state.sort), bv = sortValue(b, state.sort);
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : 1;
    });
  }

  /* ---- rendering ---- */
  function renderStats() {
    var rows = DATA.rows || [];
    var top = rows.length ? money(rows[0].implied_value_usd) : 'n/a';
    var tvl = rows.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
    /* Median implied value, so the top row is read against the middle of
       the board instead of on its own. */
    var vals = rows.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var med = vals.length ? money(vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2) : 'n/a';
    /* Top category by combined implied value, so the board's concentration
       is visible without scrolling to the calibration table. */
    var byCat = {};
    rows.forEach(function (r) { var c = r.category || 'Other'; byCat[c] = (byCat[c] || 0) + r.implied_value_usd; });
    var topCat = '', topCatVal = 0;
    Object.keys(byCat).forEach(function (c) { if (byCat[c] > topCatVal) { topCat = c; topCatVal = byCat[c]; } });
    document.getElementById('stats').innerHTML =
      '<div><dt>Watchlist covered</dt><dd>' + esc(DATA.watchlist_size) + ' <small>/ ' + esc(DATA.watchlist_size) + '</small></dd></div>' +
      '<div><dt>Pre-token rows</dt><dd>' + esc(DATA.board_size || rows.length) + '</dd></div>' +
      '<div><dt>Top implied value</dt><dd>' + esc(top) + '</dd></div>' +
      '<div><dt>Median implied value</dt><dd>' + esc(med) + '</dd></div>' +
      '<div><dt>Top category · ' + esc(topCat) + '</dt><dd>' + esc(money(topCatVal)) + ' <small>combined</small></dd></div>' +
      '<div><dt>Board TVL</dt><dd>' + esc(money(tvl)) + '</dd></div>';
  }
  function fillSelects() {
    var cats = {}, chains = {};
    (DATA.rows || []).forEach(function (r) {
      cats[r.category || 'Other'] = 1;
      (r.chains || []).forEach(function (c) { chains[c] = 1; });
    });
    var catSel = document.getElementById('category');
    catSel.innerHTML = '<option value="all">All categories</option>' +
      Object.keys(cats).sort().map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
    var chSel = document.getElementById('chain');
    chSel.innerHTML = '<option value="all">All chains</option>' +
      Object.keys(chains).sort().map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
  }
  function renderBoard() {
    var list = sortedRows(visibleRows());
    var max = list.length ? list[0].implied_value_usd : 1;
    document.getElementById('count').textContent = list.length + ' of ' + (DATA.rows || []).length + ' rows';
    document.getElementById('empty').hidden = list.length > 0;
    root.innerHTML = list.map(function (r) {
      var g = r.change_7d, gCls = g == null ? '' : (g >= 0 ? 'pos' : 'neg');
      var share = Math.max(3, Math.round((r.implied_value_usd / max) * 100));
      return '<tr data-slug="' + esc(r.slug) + '" class="' + (r.rank <= 3 ? 'top3' : '') + (state.sel === r.slug ? ' sel' : '') + '" tabindex="0">' +
        '<td><span class="rank-badge">' + esc(r.rank) + '</span></td>' +
        '<td><div class="pname">' + esc(r.name) + '</div><div class="psub">' + esc(r.category || 'Other') + '</div>' +
        (r.chains || []).slice(0, 2).map(function (c) { return '<span class="chain-chip">' + esc(c) + '</span>'; }).join('') + '</td>' +
        '<td class="r"><div class="imp-cell"><span class="num">' + esc(money(r.implied_value_usd)) + '</span>' +
        '<span class="bar" aria-hidden="true"><i style="width:' + share + '%"></i></span></div></td>' +
        '<td class="r num">' + esc(money(r.tvl_usd)) + '</td>' +
        '<td class="r num ' + gCls + '">' + esc(pct(g)) + '</td>' +
        '<td class="r num">' + esc(ageLabel(r.age_days)) + '</td></tr>';
    }).join('');
    document.querySelectorAll('#board thead th button').forEach(function (b) {
      var k = b.getAttribute('data-sort');
      var arrow = state.sort === k ? (state.dir < 0 ? ' ↓' : ' ↑') : '';
      b.innerHTML = esc(b.textContent.replace(/ [↓↑]$/, '')) + '<span class="arr">' + arrow + '</span>';
    });
    document.getElementById('dir').textContent = state.dir < 0 ? '↓ desc' : '↑ asc';
  }
  function renderLive() {
    var sec = document.getElementById('live-sec');
    var live = DATA.live || [];
    sec.hidden = state.tab !== 'live';
    if (!live.length) return;
    document.getElementById('live-rows').innerHTML = live.map(function (r) {
      var g = r.change_7d, gCls = g == null ? '' : (g >= 0 ? 'pos' : 'neg');
      return '<tr><td><div class="pname">' + esc(r.name) + '</div><div class="psub">' + esc(r.category || 'Other') + '</div></td>' +
        '<td class="r num">' + esc(money(r.tvl_usd)) + '</td>' +
        '<td class="r num ' + gCls + '">' + esc(pct(g)) + '</td>' +
        '<td class="r num">' + esc(money(r.mcap_usd)) + '</td></tr>';
    }).join('');
  }
  function renderDetail() {
    var row = state.sel ? bySlug(state.sel) : null;
    if (!row) {
      if (detailEl.open) detailEl.close();
      detailEl.innerHTML = '';
      return;
    }
    var m = recompute(row);
    var match = m.relDiff < 0.001;
    var cal = calibFor(row.category);
    var calNote = cal ? (cal.source === 'category-median'
      ? 'category median, ' + cal.live_count + ' live'
      : 'global median, only ' + cal.live_count + ' live') : 'category multiple';
    var watchNote = row.on_watchlist ? 'Watchlist'
      : (DATA.floor_usd != null && row.tvl_usd >= DATA.floor_usd
        ? 'Above the floor, not on the watchlist — check before farming'
        : 'Early find — below the watchlist floor');
    var steps = farmPlan(row);
    var farmHtml = steps ? '<ol class="steps">' + steps.map(function (s) {
      return '<li><div><p>' + esc(s.text) + '</p><div class="cost-time">' +
        (s.cost ? '<span class="tag cost">Cost · ' + esc(s.cost) + '</span>' : '') +
        (s.time ? '<span class="tag time">Time · ' + esc(s.time) + '</span>' : '') + '</div></div></li>';
    }).join('') + '</ol>'
      : '<p class="check">Farm plan — see board.json （见 board.json）: this data file does not carry farm_steps for this protocol yet.</p>';
    detailEl.innerHTML =
      '<article class="detail-card"><div class="detail-head">' +
      '<div class="head-row"><div>' +
      '<p class="kick">Rank ' + esc(row.rank) + ' of ' + esc(DATA.board_size || DATA.rows.length) + ' · pre-token</p>' +
      '<h2 id="detail-title">' + esc(row.name) + '</h2>' +
      '<p class="sub">' + esc(row.slug) + ' · listed ' + esc(dateLabel(row.listed_at)) + '</p></div>' +
      '<button type="button" class="close" data-close aria-label="Close details">Close</button></div>' +
      '<div class="chips"><span class="chip">Category · <b>' + esc(row.category || 'Other') + '</b></span>' +
      '<span class="chip">' + esc(watchNote) + '</span>' +
      (row.chains || []).slice(0, 4).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') +
      ((row.chains || []).length > 4 ? '<span class="chip">+' + esc((row.chains || []).length - 4) + ' more chains</span>' : '') + '</div></div>' +
      '<div class="detail-body">' +
      '<div class="kv">' +
      '<div><span>TVL</span><b>' + esc(moneyFull(row.tvl_usd)) + '</b></div>' +
      '<div><span>7-day change</span><b class="' + (row.change_7d == null ? '' : row.change_7d >= 0 ? 'pos' : 'neg') + '">' + esc(pct(row.change_7d)) + '</b></div>' +
      '<div><span>Listed</span><b>' + esc(dateLabel(row.listed_at)) + '</b></div>' +
      '<div><span>Age, no token</span><b>' + esc(ageLabel(row.age_days)) + '</b></div></div>' +
      '<section><h3>Model breakdown</h3><div class="model-rows">' +
      '<div class="mr"><span>Base — TVL × ' + esc(m.multiple.toFixed(4)) + ' (' + esc(calNote) + ')</span><b>' + esc(moneyFull(m.base)) + '</b></div>' +
      '<div class="mr"><span>Growth — 7d ' + esc(pct(m.growthPct)) + ' clamped</span><b>× ' + esc(m.dispGrowth.toFixed(4)) + '</b></div>' +
      '<div class="mr"><span>Maturity — ' + esc(m.ageForModel) + ' days' + (m.unknownAge ? ' (age unknown, 365 used)' : '') + '</span><b>× ' + esc(m.dispMaturity.toFixed(4)) + '</b></div>' +
      '<div class="mr"><span>Chains — ' + esc((row.chains || []).length) + ' chain' + ((row.chains || []).length === 1 ? '' : 's') + '</span><b>× ' + esc(m.dispChains.toFixed(4)) + '</b></div>' +
      '<div class="mr total"><span>Implied value</span><b>' + esc(moneyFull(row.implied_value_usd)) + '</b></div></div>' +
      '<p class="check ' + (match ? 'ok' : '') + '">' + (match ? '✓ Recomputed in this page: ' + esc(moneyFull(m.implied)) + ' — matches the board’s number.'
        : 'Note: recomputation gives ' + esc(moneyFull(m.implied)) + ' — the data may be stale.') + '</p></section>' +
      '<section><h3>Farm plan</h3>' + farmHtml + '</section>' +
      '</div></article>';
    if (typeof detailEl.showModal === 'function') {
      if (!detailEl.open) detailEl.showModal();
    } else if (!detailEl.open) {
      detailEl.setAttribute('open', '');
    }
  }
  function renderCalibration() {
    var body = document.getElementById('calibration-rows');
    var cal = (DATA.calibration || []).slice().sort(function (a, b) { return a.category < b.category ? -1 : 1; });
    if (!cal.length) {
      body.innerHTML = '<tr><td colspan="4">No calibration table in this data file.</td></tr>';
      return;
    }
    body.innerHTML = cal.map(function (r) {
      var src = r.source === 'category-median' ? 'Category-median' : 'Global-median';
      var cls = r.source === 'category-median' ? 'src-cat' : 'src-global';
      return '<tr><td><div class="pname">' + esc(r.category) + '</div></td>' +
        '<td class="r num">' + esc(r.live_count) + '</td>' +
        '<td class="r num">' + esc(Number(r.multiple).toFixed(4)) + '</td>' +
        '<td class="' + cls + '">' + esc(src) + '</td></tr>';
    }).join('');
    var catN = cal.filter(function (r) { return r.source === 'category-median'; }).length;
    var g = DATA.global_multiple;
    document.getElementById('calib-note').textContent =
      'Global multiple ' + (g == null ? '—' : Number(g).toFixed(4)) +
      ' — the median mcap/TVL across the snapshot’s live-token protocols. ' +
      cal.length + ' categories; ' + catN + ' use their own category median (5+ live comparables), ' +
      'the rest fall back to the global median. Every multiple is clamped to 0.08–0.50.';
  }
  function renderAll() { renderStats(); renderBoard(); renderLive(); renderDetail(); renderCalibration(); }
  function setTab(tab) {
    state.tab = tab;
    document.getElementById('tab-pre').setAttribute('aria-selected', tab === 'pre' ? 'true' : 'false');
    document.getElementById('tab-live').setAttribute('aria-selected', tab === 'live' ? 'true' : 'false');
    document.querySelector('.board-col .table-card').style.display = tab === 'pre' ? '' : 'none';
    document.querySelector('.table-foot').style.display = tab === 'pre' ? '' : 'none';
    renderLive();
  }
  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('q')) { state.q = p.get('q'); document.getElementById('q').value = state.q; }
    if (p.get('category')) state.cat = p.get('category');
    if (p.get('cat')) state.cat = p.get('cat');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('p')) state.sel = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.cat !== 'all') p.set('category', state.cat);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.sort !== 'implied') p.set('sort', state.sort);
    if (state.sel) p.set('p', state.sel);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  if (!DATA || !Array.isArray(DATA.rows)) {
    document.getElementById('stats').innerHTML = '<div><dt>Data</dt><dd>missing</dd></div>';
    root.innerHTML = '';
    detailEl.innerHTML = '<div class="detail-card"><div class="detail-empty"><b>No data loaded.</b><br>' +
      'This page reads the data file written beside it by the entry program. Run the program first, then reload.</div></div>';
    return;
  }

  /* formula line + constants, from the data's own model — never hard-coded twice */
  var mc = modelConsts();
  var gm = DATA.global_multiple;
  document.getElementById('formula').textContent =
    'implied = TVL × category multiple × (1 + clamp(7d, ' + mc.lo + ', ' + mc.hi + ') ÷ 100 × ' + mc.gw + ')' +
    ' × (' + mc.mf + ' + min(age, ' + mc.md + ') ÷ ' + mc.md + ' × ' + mc.mr + ')' +
    ' × (1 + min(chains − 1, ' + mc.cbc + ') × ' + mc.cb + ')';
  document.getElementById('m-global').textContent = gm == null ? '—' : Number(gm).toFixed(4);
  document.getElementById('meta-asof').textContent = 'Snapshot ' + (DATA.as_of || '—');
  document.getElementById('meta-model').textContent = 'model ' + (DATA.model_version || 'radar-2');
  document.getElementById('foot-asof').textContent = DATA.as_of || '—';

  fillSelects();
  readHash();
  document.getElementById('category').value = state.cat;
  document.getElementById('chain').value = state.chain;
  document.getElementById('sort').value = state.sort;
  renderAll();

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderBoard(); });
  document.getElementById('category').addEventListener('change', function (e) { state.cat = e.target.value; writeHash(); renderBoard(); });
  document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderBoard(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; writeHash(); renderBoard(); });
  document.getElementById('dir').addEventListener('click', function () { state.dir = -state.dir; renderBoard(); });
  document.getElementById('clear').addEventListener('click', function () {
    state.q = ''; state.cat = 'all'; state.chain = 'all';
    document.getElementById('q').value = ''; document.getElementById('category').value = 'all'; document.getElementById('chain').value = 'all';
    writeHash(); renderBoard();
  });
  document.getElementById('tab-pre').addEventListener('click', function () { setTab('pre'); });
  document.getElementById('tab-live').addEventListener('click', function () { setTab('live'); });
  document.querySelectorAll('#board thead th button').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = -1; }
      document.getElementById('sort').value = state.sort;
      writeHash(); renderBoard();
    });
  });
  root.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    state.sel = tr.getAttribute('data-slug');
    writeHash(); renderBoard(); renderDetail();
  });
  detailEl.addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) detailEl.close();
  });
  detailEl.addEventListener('close', function () {
    state.sel = null;
    writeHash(); renderBoard(); renderDetail();
  });
  root.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-slug]')) {
      e.preventDefault();
      state.sel = e.target.getAttribute('data-slug');
      writeHash(); renderBoard(); renderDetail();
    }
  });
})();
