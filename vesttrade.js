// Mount Hsui Soan — Vest-style simulator on top of Zhuge Charts.
// Rules modelled from Vest Markets docs/FAQ summaries (Nov–Dec 2026): maker 0 bp; taker 0.25 bp indices & commodities, 1 bp stocks & crypto;
// hourly funding (longs pay); 1 unit = $1 per point on index perps (1 NQ = 20 units, 1 ES = 50 units);
// leverage caps ES 75x, NQ 50x, BTC 25x, most others 5x; weekend cut from Fri 4:10 PM ET (ES/NQ/RTY 5x, GC/SI 3x);
// evaluation: static max drawdown on starting capital incl. open P&L; optional daily loss floor set from balance at 8 PM ET.
(function () {
  'use strict';
  const LS = 'zhuge:vest:v1';
  const MK = {
    ES:  { lev: 75, bp: 0.25, tick: 0.25, hs: [0.125, 0.375], fund: 0.000487e-2, wk: 5, kind: 'idx', units: [['MES', 5], ['ES', 50]] },
    NQ:  { lev: 50, bp: 0.25, tick: 0.25, hs: [0.25, 1.0], fund: 0.000545e-2, wk: 5, kind: 'idx', units: [['MNQ', 2], ['NQ', 20]] },
    RTY: { lev: 50, bp: 0.25, tick: 0.1, hs: [0.1, 0.2], fund: 0.0005e-2, wk: 5, kind: 'idx', units: [['M2K', 5], ['RTY', 50]] },
    GC:  { lev: 5, bp: 0.25, tick: 0.1, hs: [0.1, 0.2], fund: 0.0002e-2, wk: 3, kind: 'cmd', units: [['MGC', 10], ['GC', 100]] },
    SI:  { lev: 5, bp: 0.25, tick: 0.005, hs: [0.005, 0.01], fund: 0.0002e-2, wk: 3, kind: 'cmd', units: [['SIL', 1000], ['SI', 5000]] },
    CL:  { lev: 5, bp: 0.25, tick: 0.01, hs: [0.01, 0.02], fund: 0.0002e-2, wk: 5, kind: 'cmd', units: [['MCL', 100], ['CL', 1000]] },
    PL:  { lev: 5, bp: 0.25, tick: 0.1, hs: [0.1, 0.3], fund: 0.0002e-2, wk: 5, kind: 'cmd', units: [['PL', 50]] },
    SPY: { lev: 5, bp: 1, tick: 0.01, hs: [0.005, 0.02], fund: 0.05 / 8760, wk: 5, kind: 'stk', units: [['10 sh', 10], ['100 sh', 100]] },
    QQQ: { lev: 5, bp: 1, tick: 0.01, hs: [0.005, 0.02], fund: 0.05 / 8760, wk: 5, kind: 'stk', units: [['10 sh', 10], ['100 sh', 100]] },
    BTCUSDT:  { lev: 25, bp: 1, tick: 0.1, hsBp: 0.5, fund: 0.1095 / 8760, kind: 'cry', units: [['0.01', 0.01], ['0.1', 0.1], ['1 BTC', 1]] },
    XRPUSDT:  { lev: 5, bp: 1, tick: 0.0001, hsBp: 1, fund: 0.1095 / 8760, kind: 'cry', units: [['1k', 1000], ['10k', 10000]], noFunded: true },
    DOGEUSDT: { lev: 5, bp: 1, tick: 0.00001, hsBp: 1, fund: 0.1095 / 8760, kind: 'cry', units: [['10k', 10000], ['100k', 100000]] },
  };
  const mk = s => MK[s] || { lev: 5, bp: 1, tick: 0.01, hs: [0.01, 0.02], fund: 0, wk: 5, kind: 'oth', units: [['1', 1]] };
  const SIZES = { '1step': [1000, 2500, 5000, 10000, 25000, 50000, 100000], instant: [500, 1000, 2500, 5000, 10000, 25000, 50000, 100000] };
  const TAG = '⛰';
  const G = '#e8c25a', R = '#d2392b', MUTE = '#a39672';

  // ---------- helpers
  const fmt = (x, d = 2) => (x == null || !isFinite(x)) ? '—' : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const usd = x => (x < 0 ? '−$' : '$') + fmt(Math.abs(x));
  const pxd = s => { const t = mk(s).tick; return t >= 1 ? 0 : Math.min(5, Math.ceil(-Math.log10(t) - 1e-9)); };
  const fp = (s, p) => fmt(p, pxd(s));
  const etParts = t => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)); const o = {}; for (const x of p) o[x.type] = x.value; return { wd: o.weekday, h: +o.hour % 24, m: +o.minute, ymd: `${o.year}-${o.month}-${o.day}` }; };
  const etStr = t => t ? new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  // the trading day for the daily loss limit starts at 8 PM ET
  const dllKey = t => { const e = etParts(t); if (e.h >= 20) { const n = etParts(t + 5 * 3600000); return n.ymd; } return e.ymd; };
  const hs = (s, px, t) => { const m = mk(s); if (m.hsBp) return px * m.hsBp / 1e4; const e = etParts(t || Date.now()); const mins = e.h * 60 + e.m; return (mins >= 570 && mins < 960) ? m.hs[0] : m.hs[1]; };
  const weekendCut = (s, t) => { const m = mk(s); if (m.kind === 'cry' || !t) return null; const e = etParts(t); const mins = e.h * 60 + e.m;
    const inCut = (e.wd === 'Fri' && mins >= 970) || e.wd === 'Sat' || (e.wd === 'Sun' && mins < 1080); return inCut ? m.wk : null; };
  const maxLev = (s, t) => { const w = weekendCut(s, t); return w ? Math.min(w, mk(s).lev) : mk(s).lev; };

  // ---------- state
  let S = null;
  try { S = JSON.parse(localStorage.getItem(LS)); } catch (e) {}
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) {} };
  function newAccount(cfg) {
    S = { acct: { ...cfg, start: cfg.size, balance: cfg.size, dayBal: cfg.size, dayKey: null, status: 'active', fees: 0, funding: 0, created: Date.now(), hiEq: cfg.size, loEq: cfg.size },
      pos: {}, orders: [], fills: [], trades: [], marks: {}, lastT: null, seq: 1, ui: (S && S.ui) || { type: 'market', amt: '', amtUsd: true, tab: 'pos', tif: 'GTC' }, ordLog: [], fundLog: [] };
    save();
  }

  // ---------- chart access
  const cell = () => window.__ws?.cells?.()[0];
  const chart = () => cell()?.chart;
  const sym = () => cell()?.symbol || new URLSearchParams(location.search).get('s') || 'ES';
  const prov = () => chart()?.data?.providerInstance?.('zhuge');
  const tfMs = () => { const t = String(cell()?.timeframe || '5'); if (/^\d+$/.test(t)) return +t * 60000; const n = parseInt(t) || 1; return /D/i.test(t) ? n * 864e5 : /W/i.test(t) ? n * 6048e5 : /S/i.test(t) ? n * 1000 : 60000; };
  const replayT = () => { const st = chart()?.replay?.state; return st?.active && st.cursorTime ? st.cursorTime + tfMs() : null; };
  async function bars(s, from, to) { const P = prov(); if (!P) return []; try { return await P.getBars(s, '1', { from, to }); } catch (e) { return []; } }


  const _latest = {}; // symbol -> last saved 1m bar (live view only; saved data doesn't change while open)
  async function latestBar(s, get) {
    if (_latest[s] !== undefined) return _latest[s];
    _latest[s] = null; let t = Date.now();
    for (const days of [2, 10, 45, 120, 400, 1500]) {
      const b = await get(s, t - days * 864e5, t); if (b && b.length) { _latest[s] = b[b.length - 1]; break; }
    }
    return _latest[s];
  }

  // ---------- account math
  const upnl = (s, p, px) => p.qty * ((px ?? S.marks[s] ?? p.entry) - p.entry);
  const equity = (over) => { let e = S.acct.balance; for (const [s, p] of Object.entries(S.pos)) e += upnl(s, p, over && over[s]); return e; };
  const usedMargin = () => Object.entries(S.pos).reduce((a, [s, p]) => a + Math.abs(p.qty) * (S.marks[s] ?? p.entry) / (p.lev || 1), 0);
  const ddFloor = () => S.acct.start * (1 - S.acct.dd / 100);
  const dllFloor = () => S.acct.dll ? S.acct.dayBal * (1 - S.acct.dll / 100) : -Infinity;
  const floor = () => Math.max(ddFloor(), dllFloor());
  const target = () => S.acct.type === '1step' ? S.acct.start * (1 + S.acct.tgt / 100) : null;
  const getLev = s => Math.max(1, Math.min(((S.ui.levBy || {})[s]) ?? mk(s).lev, mk(s).lev)); // Vest: leverage chosen per market (Change Leverage)
  const effLev = () => { const eq = equity(); const n = Object.entries(S.pos).reduce((a, [k, q]) => a + Math.abs(q.qty) * (S.marks[k] ?? q.entry), 0); return eq > 0 ? n / eq : 0; };
  const notionalAll = () => Object.entries(S.pos).reduce((a, [k, q]) => a + Math.abs(q.qty) * (S.marks[k] ?? q.entry), 0);
  const tradingPower = (s, t) => Math.max(0, equity() * Math.min(getLev(s), maxLev(s, t)) - notionalAll());
  const health = () => { const a = S.acct; const fl = floor(); const span = fl === ddFloor() ? a.start * a.dd / 100 : a.dayBal * a.dll / 100; return Math.max(0, Math.min(1, (equity() - fl) / span)); };
  const fee = (s, qty, px, taker) => taker ? Math.abs(qty) * px * mk(s).bp / 1e4 : 0;

  function applyFill(s, side, qty, px, taker, why, t) {
    const f = fee(s, qty, px, taker);
    S.acct.balance -= f; S.acct.fees += f;
    let p = S.pos[s]; const dq = side * qty; let realized = 0;
    if (!p) { p = S.pos[s] = { qty: 0, entry: px, lev: getLev(s), t, fees: 0, funding: 0, maxQ: 0, tp: null, sl: null }; }
    p.fees += f;
    if (p.qty === 0 || Math.sign(p.qty) === Math.sign(dq)) {
      p.entry = (p.entry * Math.abs(p.qty) + px * Math.abs(dq)) / (Math.abs(p.qty) + Math.abs(dq)); p.qty += dq;
      if (p.qty === dq) { p.t = t; }
    } else {
      const closeQ = Math.min(Math.abs(p.qty), Math.abs(dq));
      realized = closeQ * (px - p.entry) * Math.sign(p.qty);
      S.acct.balance += realized; p.realized = (p.realized || 0) + realized;
      const rem = p.qty + dq;
      if (Math.abs(rem) < 1e-12 || Math.sign(rem) !== Math.sign(p.qty)) {
        S.trades.unshift({ s, side: p.qty > 0 ? 'Long' : 'Short', qty: p.maxQ, entry: p.entry, exit: px, gross: p.realized, fees: p.fees, funding: p.funding, net: p.realized - p.fees + p.funding, tIn: p.t, tOut: t, why });
        S.orders = S.orders.filter(o => !(o.s === s && o.reduce));
        delete S.pos[s];
        if (Math.abs(rem) > 1e-12) { S.pos[s] = { qty: rem, entry: px, lev: p.lev, t, fees: 0, funding: 0, maxQ: Math.abs(rem), tp: null, sl: null }; }
        p = S.pos[s];
      } else { p.qty = rem; }
    }
    if (p) p.maxQ = Math.max(p.maxQ || 0, Math.abs(p.qty));
    S.fills.unshift({ s, side: side > 0 ? 'Buy' : 'Sell', qty, px, fee: f, taker, why, t, realized });
    if (S.fills.length > 400) S.fills.length = 400;
    checkTarget(t);
  }
  function checkTarget(t) {
    const tg = target(); if (S.acct.status !== 'active' || tg == null) return;
    if (S.acct.balance >= tg && Object.keys(S.pos).length === 0) { S.acct.status = 'passed'; S.acct.endT = t; toast('PASSED — profit target reached. Start your funded account from the Account tab.'); }
  }
  function breach(reason, t) {
    S.acct.status = 'breached'; S.acct.endT = t; S.acct.why = reason;
    S.orders = [];
    toast('ACCOUNT BREACHED — ' + reason + '. On Vest this closes the account for good.');
  }

  // ---------- order entry
  let lastPx = {}; // s -> {px, t}
  function marketOpen(s, t) { const m = mk(s); if (m.kind === 'cry') return true; const lp = lastPx[s]; return lp && t && (t - lp.t) <= 5 * 60000; }
  function canTrade() { if (!S) return 'Set up an account first.'; if (S.acct.status === 'breached') return 'Account breached — start a new one.'; if (S.acct.status === 'passed') return 'Evaluation passed — start the funded account (Account tab).'; return null; }
  function sizeCheck(s, side, qty, px, t) {
    const p = S.pos[s]; const newQ = (p ? p.qty : 0) + side * qty;
    if (p && Math.abs(newQ) <= Math.abs(p.qty) + 1e-12 && Math.sign(newQ || p.qty) === Math.sign(p.qty)) return null; // reducing is always allowed
    if (mk(s).noFunded) return `${s} can't be traded on Vest prop accounts.`;
    const lev = Math.min(getLev(s), maxLev(s, t)); const eq = equity();
    const after = notionalAll() - (p ? Math.abs(p.qty) * (S.marks[s] ?? p.entry) : 0) + Math.abs(newQ) * px;
    if (after > eq * lev + 1e-6) return `Not enough trading power: this order needs ${usd(Math.abs(newQ) * px)} but you have ${usd(Math.max(0, eq * lev - (after - Math.abs(newQ) * px)))} at ${lev}x${weekendCut(s, t) ? ' (weekend leverage cut)' : ''}. Raise leverage (max ${maxLev(s, t)}x) or lower the amount.`;
    return null;
  }
  const pn = s => s.replace(/USDT$/, '') + '-PERP';
  const unitsDec = s => mk(s).kind === 'cry' ? 4 : 2;
  const roundU = (s, q) => { const d = Math.pow(10, unitsDec(s)); return Math.floor(q * d + 1e-9) / d; };
  function orderUnits(s, px) { const u = S.ui; const a = Number(u.amt); if (!(a > 0) || !px) return 0; return roundU(s, u.amtUsd !== false ? a / px : a); }
  function logOrder(o, status, t) { S.ordLog = S.ordLog || []; S.ordLog.unshift({ ...o, status, tLog: t }); if (S.ordLog.length > 400) S.ordLog.length = 400; }
  function place(side) {
    const err = canTrade(); if (err) return toast(err);
    const s = sym(); const t = replayT() ?? lastPx[s]?.t; const lp = lastPx[s]?.px; if (lp == null) return toast('No price yet — start a replay.');
    const u = S.ui; const type = u.type || 'market'; const h = hs(s, lp, t);
    const tp = u.tpsl ? (Number(u.tp) || null) : null, sl = u.tpsl ? (Number(u.sl) || null) : null;
    if (u.reduce) { const p = S.pos[s]; if (!p || Math.sign(p.qty) === side) return toast('Reduce Only: there is no opposite position to reduce.'); }
    if (type === 'market') {
      if (!marketOpen(s, t)) return toast(`${s} market is closed right now.`);
      const fill = lp + side * h; let qty = orderUnits(s, fill); if (!(qty > 0)) return toast('Enter an amount.');
      if (u.reduce) qty = Math.min(qty, Math.abs(S.pos[s].qty));
      const e = sizeCheck(s, side, qty, fill, t); if (e) return toast(e);
      const o = { id: S.seq++, s, side, qty, type: 'market', px: fill, t };
      applyFill(s, side, qty, fill, true, 'market', t); logOrder(o, 'Filled', t);
      if (S.pos[s] && (tp || sl)) setBrackets(s, tp, sl);
    } else if (type === 'limit') {
      const px = Number(u.px); if (!(px > 0)) return toast('Enter a limit price.');
      let qty = orderUnits(s, px); if (!(qty > 0)) return toast('Enter an amount.');
      const crosses = side > 0 ? px >= lp + h : px <= lp - h;
      const tif = u.tif || 'GTC';
      if (crosses && tif === 'ALO') return toast('Post Only (ALO) rejected: that price would fill immediately as a taker.');
      if (crosses) { // marketable limit → fills now as taker at the ask/bid
        if (!marketOpen(s, t)) return toast(`${s} market is closed right now.`);
        const fill = side > 0 ? lp + h : lp - h; if (u.reduce) qty = Math.min(qty, Math.abs(S.pos[s].qty));
        const e = sizeCheck(s, side, qty, fill, t); if (e) return toast(e);
        applyFill(s, side, qty, fill, true, 'limit (taker)', t); logOrder({ id: S.seq++, s, side, qty, type: 'limit', px, t }, 'Filled', t);
        if (S.pos[s] && (tp || sl)) setBrackets(s, tp, sl);
      } else {
        if (tif === 'IOC') { logOrder({ id: S.seq++, s, side, qty, type: 'limit', px, t }, 'Cancelled (IOC, no fill)', t); save(); render(); return toast('IOC limit cancelled: nothing to fill at that price right now. Use GTC to rest it.'); }
        const e = sizeCheck(s, side, qty, px, t); if (e) return toast(e);
        const o = { id: S.seq++, s, side, qty, type: 'limit', px, reduce: !!u.reduce, tp, sl, t };
        S.orders.push(o); logOrder(o, 'Open', t); toast(`Limit ${side > 0 ? 'buy' : 'sell'} ${fmt(qty, unitsDec(s))} ${s} @ ${fp(s, px)} placed.`);
      }
    } else { // scale: N limit orders spread evenly between two prices
      const a = Number(u.sStart), b = Number(u.sEnd), n = Math.max(2, Math.min(20, Math.round(Number(u.sN) || 5)));
      if (!(a > 0 && b > 0)) return toast('Enter a start and end price.');
      const mid = (a + b) / 2; const tot = orderUnits(s, mid); if (!(tot > 0)) return toast('Enter an amount.');
      const each = roundU(s, tot / n); if (!(each > 0)) return toast('Amount too small to split into ' + n + ' orders.');
      const e = sizeCheck(s, side, each * n, mid, t); if (e) return toast(e);
      for (let k = 0; k < n; k++) { const px = a + (b - a) * k / (n - 1);
        if (side > 0 ? px >= lp + h : px <= lp - h) continue;
        const o = { id: S.seq++, s, side, qty: each, type: 'limit', px, reduce: !!u.reduce, t, scale: true }; S.orders.push(o); logOrder(o, 'Open', t); }
      toast(`Scale: ${n} limit orders of ${fmt(each, unitsDec(s))} ${s} from ${fp(s, a)} to ${fp(s, b)}.`);
    }
    save(); lastHTML = ''; render();
  }
  function setBrackets(s, tp, sl) {
    const p = S.pos[s]; if (!p) return;
    S.orders = S.orders.filter(o => !(o.s === s && o.reduce));
    const side = -Math.sign(p.qty);
    if (tp) S.orders.push({ id: S.seq++, s, side, qty: Math.abs(p.qty), type: 'limit', px: tp, reduce: true, tag: 'TP' });
    if (sl) S.orders.push({ id: S.seq++, s, side, qty: Math.abs(p.qty), type: 'stop', px: sl, reduce: true, tag: 'SL' });
    p.tp = tp; p.sl = sl;
  }
  function maxAdd(s, t) { const lp = lastPx[s]?.px; if (!lp) return 0; return roundU(s, tradingPower(s, t) / lp); }
  // price on this market where the account fails (equity hits the floor) or passes (balance reaches target after closing)
  function failPass(s, qty, entry) {
    if (!qty) return {}; const a = S.acct; const otherU = Object.entries(S.pos).filter(([k]) => k !== s).reduce((x, [k, q]) => x + upnl(k, q), 0);
    const base = a.balance + otherU; const exitFee = px => Math.abs(qty) * px * mk(s).bp / 1e4;
    const fail = entry + (floor() - base) / qty; const tg = target();
    let pass = tg != null ? entry + (tg - base) / qty : null; if (pass != null) pass += Math.sign(qty) * exitFee(pass) / Math.abs(qty);
    return { fail, pass, failFloor: floor() === ddFloor() ? 'max drawdown' : 'daily loss limit' };
  }
  function setLev(s, v) {
    const t = replayT() ?? lastPx[s]?.t; v = Math.max(1, Math.min(Math.round(v), maxLev(s, t)));
    if (Object.keys(S.pos).length && S.acct.status === 'active' && notionalAll() > equity() * v + 1e-6 && S.pos[s]) { toast(`Can't change ${s} to ${v}x: your open positions (${usd(notionalAll())}) are bigger than ${usd(equity())} × ${v}x.`); return false; }
    S.ui.levBy = S.ui.levBy || {}; S.ui.levBy[s] = v; if (S.pos[s]) S.pos[s].lev = v; save(); lastHTML = ''; render(); toast(`${pn(s)} leverage set to ${v}x.`); return true;
  }
  function levModal() {
    const s = sym(); const t = replayT() ?? lastPx[s]?.t; const mx = maxLev(s, t); let cur = Math.min(getLev(s), mx);
    const presets = [1, 5, 10, 15, 20, 25, 50, 75].filter(x => x < mx); presets.push(mx);
    modal.style.display = 'flex';
    const draw = () => { modal.innerHTML = `<div class="box" style="width:400px"><div style="display:flex;justify-content:space-between"><h3 style="letter-spacing:0;color:#eadfbf">Change Leverage</h3><span id="lv-x" style="cursor:pointer;color:${MUTE}">✕</span></div>
      <div class="m" style="font-size:13px;margin:4px 0 14px">Control the leverage used for ${pn(s)} positions. The maximum leverage is ${mx}x${weekendCut(s, t) ? ' (weekend cut)' : ''}.</div>
      <div style="text-align:center;font-size:30px;margin:6px 0 10px" id="lv-v">${cur}x</div>
      <input id="lv-r" type="range" min="1" max="${mx}" value="${cur}" style="width:100%"><div class="v-kv"><span>1x</span><span>Max ${mx}x</span></div>
      <div class="v-row">${presets.map(x => `<button class="v-btn" data-lp="${x}" style="flex:1;${x === cur ? 'border-color:#eadfbf' : ''}">${x}x</button>`).join('')}</div>
      <button class="v-go b" id="lv-go" style="margin-top:12px">Change to ${cur}x</button></div>`;
      document.getElementById('lv-x').onclick = () => modal.style.display = 'none';
      document.getElementById('lv-r').oninput = e => { cur = +e.target.value; document.getElementById('lv-v').textContent = cur + 'x'; document.getElementById('lv-go').textContent = 'Change to ' + cur + 'x'; };
      modal.querySelectorAll('[data-lp]').forEach(b => b.onclick = () => { cur = +b.dataset.lp; draw(); });
      document.getElementById('lv-go').onclick = () => { if (setLev(s, cur)) modal.style.display = 'none'; }; };
    draw();
  }
  function closePos(s, why = 'manual close') {
    const p = S.pos[s]; if (!p) return; const t = replayT() ?? lastPx[s]?.t; const lp = lastPx[s]?.px ?? S.marks[s];
    if (S.acct.status === 'active' && !marketOpen(s, t)) return toast(`${s} market is closed — the position can't be adjusted until it reopens.`);
    const side = -Math.sign(p.qty); applyFill(s, side, Math.abs(p.qty), lp + side * hs(s, lp, t), true, why, t); save(); render();
  }

  // ---------- simulation per 1-minute bar
  function stepBar(s, b) {
    const a = S.acct; if (a.status === 'breached') { S.marks[s] = b.close; return; }
    // 8 PM ET daily reset
    const k = dllKey(b.time); if (a.dayKey !== k) { a.dayKey = k; a.dayBal = a.balance; }
    // hourly funding (longs pay, shorts receive)
    const p0 = S.pos[s];
    if (p0) { const hr = Math.floor(b.time / 3600000); if (p0.fundHr == null) p0.fundHr = hr; while (p0.fundHr < hr) { p0.fundHr++; const pay = Math.abs(p0.qty) * b.open * mk(s).fund * Math.sign(p0.qty); a.balance -= pay; a.funding -= pay; p0.funding -= pay; S.fundLog = S.fundLog || []; S.fundLog.unshift({ t: p0.fundHr * 3600000, s, size: p0.qty, rate: mk(s).fund, pay: -pay }); if (S.fundLog.length > 500) S.fundLog.length = 500; } }
    const h = hs(s, b.close, b.time);
    // working orders: stops first (strict), then limits
    for (const pass of ['stop', 'limit']) {
      for (const o of [...S.orders]) {
        if (o.s !== s || o.type !== pass || !S.orders.includes(o)) continue;
        if (o.reduce && !S.pos[s]) { S.orders = S.orders.filter(x => x !== o); continue; }
        let fill = null;
        if (o.type === 'stop') { if (o.side > 0 && b.high + h >= o.px) fill = Math.max(o.px, b.open + h); if (o.side < 0 && b.low - h <= o.px) fill = Math.min(o.px, b.open - h); }
        else { if (o.side > 0 && b.low + h <= o.px) fill = o.px; if (o.side < 0 && b.high - h >= o.px) fill = o.px; }
        if (fill == null) continue;
        S.orders = S.orders.filter(x => x !== o); logOrder(o, 'Filled @ ' + fp(s, fill), b.time);
        const q = o.reduce ? Math.min(o.qty, Math.abs(S.pos[s]?.qty || 0)) : o.qty;
        if (!q) continue;
        if (!o.reduce && sizeCheck(s, o.side, q, fill, b.time)) { toast(`Order #${o.id} rejected at fill: not enough margin.`); continue; }
        const wasFlat = !S.pos[s];
        applyFill(s, o.side, q, fill, o.type === 'stop', o.reduce ? (o.tag === 'TP' ? 'take profit' : 'stop loss') : o.type + ' order', b.time);
        if (S.pos[s]) S.pos[s].lev = Math.min(getLev(s), maxLev(s, b.time));
        if (wasFlat && S.pos[s] && (o.tp || o.sl)) setBrackets(s, o.tp, o.sl);
        if (o.reduce) toast(`${o.tag === 'TP' ? 'Take profit' : 'Stop loss'} filled on ${s} @ ${fp(s, fill)}`);
      }
    }
    // weekend leverage cut (Fri 4:10 PM ET)
    const p = S.pos[s];
    if (p) { const cut = weekendCut(s, b.time); if (cut && !p.cutDone) { p.cutDone = true; const eq = equity(); const maxQ = eq * cut / b.close;
      if (Math.abs(p.qty) > maxQ) { if (eq < a.start * 0.99) { applyFill(s, -Math.sign(p.qty), Math.abs(p.qty), b.close - Math.sign(p.qty) * h, true, 'weekend leverage cut (closed)', b.time); toast(`${s} closed by Vest's weekend leverage cut.`); }
        else { const red = Math.abs(p.qty) - maxQ; applyFill(s, -Math.sign(p.qty), red, b.close - Math.sign(p.qty) * h, true, 'weekend leverage cut (reduced)', b.time); toast(`${s} reduced to ${cut}x by Vest's weekend leverage cut.`); } } }
      else if (!cut) p.cutDone = false; }
    // drawdown / daily loss check against equity at this bar's worst price
    const pp = S.pos[s];
    if (pp && a.status === 'active') {
      const worstPx = pp.qty > 0 ? b.low : b.high; const worst = equity({ [s]: worstPx }); const fl = floor();
      if (worst <= fl) {
        const other = equity({ [s]: pp.entry }) - a.balance;
        let bpx = pp.entry + (fl - a.balance - other) / pp.qty; bpx = Math.min(Math.max(bpx, b.low), b.high);
        const which = fl === ddFloor() ? `max drawdown (${a.type === 'instant' ? usd(a.start * a.dd / 100) : a.dd + '%'} → floor ${usd(fl)})` : `daily loss limit (${a.dll}% → floor ${usd(fl)})`;
        for (const [k, q] of Object.entries({ ...S.pos })) { const px = k === s ? bpx : (S.marks[k] ?? q.entry); applyFill(k, -Math.sign(q.qty), Math.abs(q.qty), px, true, 'breach liquidation', b.time); }
        breach('hit the ' + which, b.time);
      }
    }
    S.marks[s] = b.close; lastPx[s] = { px: b.close, t: b.time };
    const eqNow = equity(); a.hiEq = Math.max(a.hiEq, eqNow); a.loEq = Math.min(a.loEq, eqNow);
    checkTarget(b.time);
  }

  let busy = false, lastSym = null, lastTickSig = '';
  async function tick() {
    if (busy || !chart() || !S) return; busy = true;
    try {
      const cs = sym(); const t = replayT();
      const syms = new Set([cs, ...Object.keys(S.pos), ...S.orders.map(o => o.s)]);
      if (t == null) { // live view: just mark to the latest saved bar
        for (const s of syms) { const lb = await latestBar(s, bars); if (lb) { lastPx[s] = { px: lb.close, t: lb.time }; S.marks[s] = lb.close; } }
      } else if (S.lastT == null || t < S.lastT || t - S.lastT > 4 * 86400000 || cs !== lastSym) {
        // jumped (new replay date / symbol): don't simulate the gap, just re-mark
        for (const s of syms) { const b = await bars(s, t - 8 * 3600000, t - 1); const lb = b[b.length - 1]; if (lb) { lastPx[s] = { px: lb.close, t: lb.time }; S.marks[s] = lb.close; } }
        S.lastT = t;
      } else if (t > S.lastT) {
        const all = [];
        for (const s of syms) { const b = await bars(s, S.lastT, t - 1); for (const x of b) if (x.time >= S.lastT && x.time < t) all.push([s, x]); }
        all.sort((a, b) => a[1].time - b[1].time);
        for (const [s, b] of all) stepBar(s, b);
        S.lastT = t;
      }
      const sig = cs + '|' + t + '|' + JSON.stringify(lastPx[cs]) + '|' + S.orders.length + '|' + Object.keys(S.pos).length + '|' + S.acct.balance;
      if (sig !== lastTickSig) { lastTickSig = sig; save(); render(); }
      lastSym = cs;
    } finally { busy = false; }
  }

  // ---------- chart lines (current symbol)
  const lineIds = {}, lineSig = {};
  function syncLines() { // replaced by the order-line overlay; just clear any old drawings
    const c = chart(); if (!c) return false;
    for (const [k, id] of Object.entries(lineIds)) { try { c.drawings.remove(id); } catch (e) {} delete lineIds[k]; }
    try { for (const d of c.drawings.all()) if ((d.text?.value || '').startsWith(TAG)) c.drawings.remove(d.id); } catch (e) {}
    return false;
  }

  // ---------- UI
  const css = document.createElement('style');
  css.textContent = `
  body{display:flex;flex-direction:column}
  #vmain{flex:1;min-height:0;display:flex}
  #vmain #workspace{flex:1;min-width:0}
  #vtk{width:300px;flex:none;border-left:1px solid #3a3018;background:linear-gradient(180deg,#14110a,#0b0a07);color:#eadfbf;font:13px Cardo,Georgia,serif;overflow:auto}
  #vbt{height:230px;flex:none;border-top:1px solid #3a3018;background:#0c0b08;color:#eadfbf;font:13px Cardo,Georgia,serif;display:flex;flex-direction:column}
  .v-h{padding:8px 12px;border-bottom:1px solid #2b2416;display:flex;justify-content:space-between;align-items:center;letter-spacing:.12em;color:${G}}
  .v-sec{padding:8px 12px}
  .v-row{display:flex;gap:6px;align-items:center;margin:6px 0}
  .v-lbl{color:${MUTE};font-size:12px;min-width:62px}
  .v-in{flex:1;min-width:0;background:#0f0d09;border:1px solid #4a3f24;color:#eadfbf;border-radius:4px;padding:5px 7px;font:inherit}
  .v-seg{display:flex;border:1px solid #4a3f24;border-radius:6px;overflow:hidden;flex:1}
  .v-seg button{flex:1;background:#100e09;border:0;color:${MUTE};padding:6px 0;cursor:pointer;font:inherit}
  .v-seg button.on{background:#2a2310;color:#f3d77a}
  .v-seg.side button.on.b{background:#3d3110;color:#f3d77a}.v-seg.side button.on.s{background:#3a1210;color:#ff8a7a}
  .v-btn{border-radius:6px;border:1px solid #7a6428;background:#14120c;color:#eadfbf;padding:5px 8px;cursor:pointer;font:inherit}
  .v-btn:hover{filter:brightness(1.3)}
  .v-go{width:100%;padding:10px 0;font-weight:700;font-size:14px;letter-spacing:.06em;border-radius:7px;cursor:pointer;font-family:inherit}
  .v-go.b{background:#3d3110;border:1px solid #d4af37;color:#f3d77a}.v-go.s{background:#3a1210;border:1px solid #d2392b;color:#ff8a7a}
  .v-kv{display:flex;justify-content:space-between;font-size:12px;color:${MUTE};margin:3px 0}.v-kv b{color:#eadfbf;font-weight:400}
  .v-chip{font-size:11px;padding:2px 7px;border-radius:10px;border:1px solid #6b5420;color:${G};letter-spacing:.06em}
  .v-chip.bad{border-color:${R};color:#ff8a7a}.v-chip.ok{border-color:#58a55c;color:#8fe39a}
  .v-bar{height:6px;background:#221d12;border-radius:3px;overflow:hidden;margin:4px 0 8px}.v-bar i{display:block;height:100%}
  .v-tabs{display:flex;gap:2px;padding:0 10px;border-bottom:1px solid #2b2416}
  .v-tabs button{background:none;border:0;border-bottom:2px solid transparent;color:${MUTE};padding:8px 12px;cursor:pointer;font:inherit}
  .v-tabs button.on{color:${G};border-bottom-color:${G}}
  .v-tbl{flex:1;overflow:auto}.v-tbl table{width:100%;border-collapse:collapse;font-size:12.5px}
  .v-tbl th{position:sticky;top:0;background:#0c0b08;color:${MUTE};font-weight:400;text-align:right;padding:5px 10px;border-bottom:1px solid #2b2416}
  .v-tbl td{text-align:right;padding:4px 10px;border-bottom:1px solid #17140d;white-space:nowrap}.v-tbl th:first-child,.v-tbl td:first-child{text-align:left}
  .g{color:${G}}.r{color:#ff6b5e}.m{color:${MUTE}}
  #vtoast{pointer-events:none;position:fixed;left:50%;top:90px;transform:translateX(-50%);z-index:99;background:#1d180c;border:1px solid #d4af37;color:#f3d77a;padding:8px 16px;border-radius:6px;font:13px Cardo,Georgia,serif;display:none;max-width:560px;text-align:center}
  #vmodal{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100;display:none;align-items:center;justify-content:center}
  #vmodal .box{width:420px;background:#120f09;border:1px solid #6b5420;border-radius:10px;padding:18px 20px;color:#eadfbf;font:14px Cardo,Georgia,serif}
  #vmodal h3{margin:0 0 4px;color:${G};letter-spacing:.12em;font-weight:400}
  #vmodal select{flex:1;background:#0f0d09;border:1px solid #4a3f24;color:#eadfbf;border-radius:4px;padding:5px;font:inherit}
  `;
  document.head.appendChild(css);
  // dock: [chart | ticket] over [bottom panel]
  const ws = document.getElementById('workspace');
  const main = document.createElement('div'); main.id = 'vmain'; ws.parentNode.insertBefore(main, ws); main.appendChild(ws);
  const tk = document.createElement('div'); tk.id = 'vtk'; main.appendChild(tk);
  const bt = document.createElement('div'); bt.id = 'vbt'; main.after(bt);
  const toastEl = document.createElement('div'); toastEl.id = 'vtoast'; document.body.appendChild(toastEl);
  const modal = document.createElement('div'); modal.id = 'vmodal'; document.body.appendChild(modal);
  let toastT; function toast(m) { toastEl.textContent = m; toastEl.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => toastEl.style.display = 'none', 5000); }

  function setupModal() {
    modal.style.display = 'flex';
    modal.innerHTML = `<div class="box"><h3>⛰ NEW VEST ACCOUNT</h3><div class="m" style="font-size:12px;margin-bottom:10px">Simulated with Vest rules. Starting a new account replaces the current one.</div>
      <div class="v-row"><span class="v-lbl">Type</span><select id="vs-type"><option value="1step">1-Step evaluation</option><option value="instant">Instant (funded, $ drawdown only)</option><option value="funded">Funded (after passing)</option></select></div>
      <div class="v-row"><span class="v-lbl">Size</span><select id="vs-size"></select></div>
      <div class="v-row" id="vs-tgtr"><span class="v-lbl">Target</span><select id="vs-tgt"><option>5</option><option selected>10</option><option>15</option><option>20</option></select><span class="m">%</span></div>
      <div class="v-row" id="vs-ddr"><span class="v-lbl">Max DD</span><select id="vs-dd"></select><span class="m">% static</span></div>
      <div class="v-row" id="vs-ddusdr"><span class="v-lbl">Max DD $</span><input class="v-in" id="vs-ddusd" type="number" min="1" step="1" value="10"><span class="m">= what you paid</span></div>
      <div class="v-row" id="vs-ddquick" style="flex-wrap:wrap"></div>
      <div class="v-row" id="vs-dllr"><span class="v-lbl">Daily loss</span><select id="vs-dll"><option value="0">None (current 1-Step)</option><option value="3">3% (legacy)</option><option value="4">4% (legacy)</option></select></div>
      <div class="v-row" style="margin-top:14px"><button class="v-btn" id="vs-cancel" style="flex:1">Cancel</button><button class="v-go b" id="vs-go" style="flex:2;padding:7px 0">Start account</button></div></div>`;
    const $ = id => document.getElementById(id);
    const refill = () => { const ty = $('vs-type').value; const sizes = ty === 'instant' ? SIZES.instant : SIZES['1step']; const def = ty === 'instant' ? 500 : 50000;
      $('vs-size').innerHTML = sizes.map(x => `<option value="${x}" ${x === def ? 'selected' : ''}>$${x.toLocaleString()}</option>`).join('');
      $('vs-ddr').style.display = ty === 'instant' ? 'none' : ''; $('vs-ddusdr').style.display = ty === 'instant' ? '' : 'none'; $('vs-ddquick').style.display = ty === 'instant' ? '' : 'none';
      const quick = () => { const sz = +$('vs-size').value; $('vs-ddquick').innerHTML = [10, 0.02 * sz, 0.04 * sz].filter((x, k, a) => a.indexOf(x) === k).map(x => `<button class="v-btn" data-dd="${x}" style="font-size:12px">$${x.toLocaleString()}${x === 10 ? '' : ' (' + Math.round(x / sz * 100) + '%)'}</button>`).join(' ');
        $('vs-ddquick').querySelectorAll('[data-dd]').forEach(b => b.onclick = () => { $('vs-ddusd').value = b.dataset.dd; }); };
      $('vs-size').onchange = quick; quick();
      $('vs-dd').innerHTML = (ty === 'instant' ? [2, 4] : [6, 7, 8]).map(x => `<option>${x}</option>`).join('');
      $('vs-tgtr').style.display = ty === '1step' ? '' : 'none'; $('vs-dllr').style.display = ty === 'instant' ? 'none' : ''; };
    $('vs-type').onchange = refill; refill();
    $('vs-cancel').onclick = () => { modal.style.display = 'none'; if (!S) setupModal(); };
    $('vs-go').onclick = () => { const ty = $('vs-type').value;
      const sz = +$('vs-size').value; const ddUsd = +$('vs-ddusd').value;
      if (ty === 'instant' && !(ddUsd > 0 && ddUsd < sz)) return toast('Enter a max drawdown in dollars (e.g. $10).');
      newAccount({ type: ty, size: sz, tgt: +$('vs-tgt').value, dd: ty === 'instant' ? ddUsd / sz * 100 : +$('vs-dd').value, dll: ty === 'instant' ? 0 : +$('vs-dll').value });
      modal.style.display = 'none'; for (const k of Object.keys(lineIds)) { try { chart().drawings.remove(lineIds[k]); } catch (e) {} delete lineIds[k]; } render(); };
  }

  function ticketHTML() {
    const s = sym(); const m = mk(s); const t = replayT() ?? lastPx[s]?.t; const lp = lastPx[s]?.px; const h = lp != null ? hs(s, lp, t) : 0;
    const u = S.ui; const type = u.type || 'market'; const lev = Math.min(getLev(s), maxLev(s, t)); const tpw = tradingPower(s, t);
    const refPx = type === 'limit' ? (Number(u.px) || lp) : type === 'scale' ? ((Number(u.sStart) + Number(u.sEnd)) / 2 || lp) : lp;
    const qty = refPx ? orderUnits(s, refPx) : 0; const value = qty * (refPx || 0);
    const pct = tpw > 0 ? Math.min(100, Math.round(value / tpw * 100)) : 0;
    const rate = type === 'market' ? m.bp / 100 : 0; const feeUsd = value * rate / 100;
    const fl = side => { if (!qty || !refPx) return 'N/A'; const p0 = S.pos[s]; const q = (p0 ? p0.qty : 0) + side * qty; if (!q) return 'N/A';
      const e = p0 && Math.sign(p0.qty) === side ? (p0.entry * Math.abs(p0.qty) + refPx * qty) / Math.abs(q) : (p0 && Math.abs(q) < Math.abs(p0.qty) ? p0.entry : refPx); const f = failPass(s, q, e).fail; return isFinite(f) && f > 0 ? fp(s, f) : 'N/A'; };
    const a = S.acct; const st = a.status; const hp = health();
    const fund1h = (m.fund * 100);
    return `<div class="v-h"><span>${pn(s)} <span class="m" style="letter-spacing:0">${lev}x</span></span><span class="v-chip ${st === 'breached' ? 'bad' : st === 'passed' ? 'ok' : ''}">${st === 'active' ? (a.type === '1step' ? 'EVALUATION' : a.type === 'instant' ? 'INSTANT' : 'FUNDED') : st.toUpperCase()}</span></div>
    <div class="v-sec" style="padding-top:4px">
      <div class="v-kv"><span>Mid Price</span><b>${lp != null ? fp(s, lp) : '—'}</b><span>1h Funding</span><b class="${fund1h > 0 ? 'r' : 'g'}">${fmt(fund1h, 6)}%</b></div>
      <div class="v-tabs" style="padding:0;margin:6px 0 8px">${['market', 'limit', 'scale'].map(k => `<button data-type="${k}" class="${type === k ? 'on' : ''}" style="flex:1">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
      <div class="v-kv" style="font-size:13px"><span id="vt-lev" style="cursor:pointer;color:#eadfbf">Leverage ${lev}x ›</span><span>Trading Power <b>${tpw >= 1e6 ? '$' + fmt(tpw / 1e6, 2) + 'M' : tpw >= 1000 ? '$' + fmt(tpw / 1000, 2) + 'K' : usd(tpw)}</b></span></div>
      ${type === 'limit' ? `<div class="v-row"><span class="v-lbl">Price</span><input class="v-in" id="vt-px" type="number" step="any" value="${u.px ?? ''}"><button class="v-btn" id="vt-mid">Mid</button></div>` : ''}
      ${type === 'scale' ? `<div class="v-row"><span class="v-lbl">Start</span><input class="v-in" id="vt-ss" type="number" step="any" value="${u.sStart ?? ''}"><span class="v-lbl" style="min-width:30px">End</span><input class="v-in" id="vt-se" type="number" step="any" value="${u.sEnd ?? ''}"></div>
        <div class="v-row"><span class="v-lbl">Orders</span><input class="v-in" id="vt-sn" type="number" min="2" max="20" step="1" value="${u.sN ?? 5}"></div>` : ''}
      <div class="v-row"><span class="v-lbl">Amount</span><input class="v-in" id="vt-amt" type="number" min="0" step="any" value="${u.amt ?? ''}" placeholder="0.00"><button class="v-btn" id="vt-unit" title="Switch USD / units">${u.amtUsd !== false ? 'USD' : s.replace('USDT', '')} ⇅</button></div>
      <div class="m" style="font-size:11px;margin-top:-2px">${qty ? (u.amtUsd !== false ? `= ${fmt(qty, unitsDec(s))} units` : `= ${usd(value)}`) + (m.units && (m.kind === 'idx' || m.kind === 'cmd') ? ' · ' + m.units.map(([n, q]) => `${fmt(qty / q, 2)} ${n}`).join(' · ') : '') : (m.kind === 'idx' || m.kind === 'cmd' ? '1 unit = $1 per point · ' + m.units.map(([n, q]) => `${n} = ${q}`).join(' · ') : '')}</div>
      <div class="v-row"><input id="vt-pct" type="range" min="0" max="100" step="1" value="${pct}" style="flex:1"><b style="width:44px;text-align:right" id="vt-pctv">${pct}%</b></div>
      <div class="v-row" style="margin-top:-2px">${[25, 50, 75, 100].map(x => `<button class="v-btn" data-pct="${x}" style="flex:1;padding:4px 0">${x}%</button>`).join('')}</div>
      <div class="v-row" style="font-size:12.5px;gap:12px"><label><input type="checkbox" id="vt-tpsl" ${u.tpsl ? 'checked' : ''}> TP/SL</label><label><input type="checkbox" id="vt-red" ${u.reduce ? 'checked' : ''}> Reduce Only</label>
        <span style="flex:1"></span><span class="m">TIF</span><select id="vt-tif" style="background:#0f0d09;color:#eadfbf;border:1px solid #4a3f24;border-radius:4px;font:inherit">${(type === 'market' ? ['IOC'] : ['GTC', 'IOC', 'ALO']).map(x => `<option ${((type === 'market' ? 'IOC' : u.tif || 'GTC') === x) ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      ${u.tpsl ? `<div class="v-row"><span class="v-lbl">TP price</span><input class="v-in" id="vt-tp" type="number" step="any" value="${u.tp ?? ''}"></div><div class="v-row"><span class="v-lbl">SL price</span><input class="v-in" id="vt-sl" type="number" step="any" value="${u.sl ?? ''}"></div>` : ''}
      <div class="v-kv"><span>Est. Slippage</span><b>${type === 'market' && qty ? usd(qty * h) : '-'}</b></div>
      <div class="v-kv"><span>Fee</span><b>${usd(feeUsd)} / ${fmt(type === 'market' ? m.bp / 100 : 0, m.bp < 1 ? 4 : 2)}%</b></div>
      <div style="border-top:1px solid #2b2416;margin:6px 0"></div>
      <div class="v-kv"><span>Order Value</span><b>${usd(value)}</b></div>
      <div class="v-kv"><span>Fail Price</span><b><span class="g">Long</span> ${fl(1)}</b></div>
      <div class="v-kv"><span></span><b><span class="r">Short</span> ${fl(-1)}</b></div>
      ${target() ? `<div class="v-kv"><span>Est. Pass Price</span><b><span class="g">Long</span> ${qty && refPx ? fp(s, failPass(s, qty, refPx).pass) : 'N/A'} · <span class="r">Short</span> ${qty && refPx ? fp(s, failPass(s, -qty, refPx).pass) : 'N/A'}</b></div>` : ''}
      <div class="v-row" style="margin-top:10px"><button class="v-go" id="vt-buy" style="background:#0f6b48;border:1px solid #16a06b;color:#d8ffe9">Buy/Long</button><button class="v-go" id="vt-sell" style="background:#7a1f1c;border:1px solid #b3261e;color:#ffd9d5">Sell/Short</button></div>
      ${S.pos[s] && (!S.pos[s].tp || !S.pos[s].sl) ? `<div class="v-row">${!S.pos[s].tp ? `<button class="v-btn" data-addtp="${s}" style="flex:1">+ TP line</button>` : ''}${!S.pos[s].sl ? `<button class="v-btn" data-addsl="${s}" style="flex:1">+ SL line</button>` : ''}</div>` : ''}
    </div>
    <div class="v-h" style="border-top:1px solid #2b2416"><span>Account Health</span><b style="color:${hp < 0.3 ? '#ff6b5e' : '#4cd964'};letter-spacing:0">${Math.round(hp * 100)}%</b></div>
    <div class="v-sec"><div style="display:flex;gap:3px;margin-bottom:8px">${[0, 1, 2, 3, 4].map(k => `<i style="flex:1;height:6px;border-radius:2px;background:${hp > k / 5 ? (hp < 0.3 ? '#d2392b' : '#16a06b') : '#2a2416'}"></i>`).join('')}</div>
      <div class="v-kv"><span>Account Value</span><b>${usd(equity())}</b></div>
      <div class="v-kv"><span>Leverage</span><b>${fmt(effLev(), effLev() ? 2 : 0)}x</b></div>
      <div class="v-kv"><span>Unrealized PnL</span><b class="${equity() - a.balance >= 0 ? 'g' : 'r'}">${equity() - a.balance >= 0 ? '+' : ''}${usd(equity() - a.balance)}</b></div>
      ${acctHTML(true)}
      <div class="v-row"><button class="v-btn" id="vt-new" style="flex:1;font-size:12px">New account</button></div></div>`;
  }
  function acctHTML(compact) {
    const a = S.acct; const eq = equity(); const fl = floor(); const tg = target();
    const room = eq - fl; const roomPct = Math.max(0, Math.min(1, room / (a.start * a.dd / 100)));
    const prog = tg ? Math.max(0, Math.min(1, (a.balance - a.start) / (tg - a.start))) : null;
    let h = `<div class="v-kv"><span>${a.type === '1step' ? '1-Step' : a.type === 'instant' ? 'Instant' : 'Funded'} · ${usd(a.start).replace('.00', '')}</span><b>${a.type === 'instant' ? usd(a.start * a.dd / 100).replace('.00', '') + ' max DD' : a.dd + '% max DD'}${a.dll ? ' · ' + a.dll + '% daily' : ''}${tg ? ' · ' + a.tgt + '% target' : ''}</b></div>
      <div class="v-kv"><span>Balance</span><b>${usd(a.balance)}</b></div>
      <div class="v-kv"><span>Equity</span><b class="${eq >= a.start ? 'g' : 'r'}">${usd(eq)}</b></div>
      <div class="v-kv"><span>Room to ${fl === ddFloor() ? 'max drawdown' : 'daily loss limit'}</span><b class="${roomPct < 0.3 ? 'r' : ''}">${usd(room)}</b></div>
      <div class="v-bar"><i style="width:${roomPct * 100}%;background:${roomPct < 0.3 ? R : '#8a7a3c'}"></i></div>`;
    if (tg) h += `<div class="v-kv"><span>Profit target ${usd(tg).replace('.00', '')}</span><b>${fmt(prog * 100, 0)}%</b></div><div class="v-bar"><i style="width:${prog * 100}%;background:${G}"></i></div>`;
    if (!compact) {
      const T = S.trades; const w = T.filter(x => x.net > 0); const net = T.reduce((x, y) => x + y.net, 0);
      h += `<div class="v-kv"><span>Max DD floor (static)</span><b>${usd(ddFloor())}</b></div>
        ${a.dll ? `<div class="v-kv"><span>Daily floor (from 8 PM ET balance ${usd(a.dayBal)})</span><b>${usd(dllFloor())}</b></div>` : ''}
        <div class="v-kv"><span>Fees paid</span><b>${usd(a.fees)}</b></div><div class="v-kv"><span>Funding</span><b>${usd(a.funding)}</b></div>
        <div class="v-kv"><span>Closed trades</span><b>${T.length} · win ${T.length ? fmt(w.length / T.length * 100, 0) : '—'}% · net ${usd(net)}</b></div>
        <div class="v-kv"><span>Lowest equity</span><b>${usd(a.loEq)}</b></div>
        ${a.status === 'breached' ? `<div class="r" style="margin-top:6px">Breached ${etStr(a.endT)} — ${a.why}.</div>` : ''}
        ${a.status === 'passed' ? `<div class="g" style="margin-top:6px">Passed ${etStr(a.endT)}. <button class="v-btn" id="vt-fund">Start funded ${usd(a.start).replace('.00', '')} account</button></div>` : ''}`;
    }
    return h;
  }
  function bottomHTML() {
    const tab = S.ui.tab || 'pos';
    const tabs = [['pos', `Active Positions${Object.keys(S.pos).length ? ' (' + Object.keys(S.pos).length + ')' : ''}`], ['ord', `Open Orders${S.orders.length ? ' (' + S.orders.length + ')' : ''}`], ['fill', 'Trade History'], ['olog', 'Order History'], ['tr', 'Positions History'], ['fund', 'Funding History'], ['acct', 'Account']];
    let body = '';
    if (tab === 'pos') body = `<table><tr><th>Market</th><th>Size</th><th>Position Value</th><th>Entry Price</th><th>Mark Price</th><th>PnL</th><th>Fail Price</th><th>Funding</th><th>TP</th><th>SL</th><th></th></tr>` +
      Object.entries(S.pos).map(([s, p]) => { const u = upnl(s, p); const mkp = S.marks[s] ?? p.entry; const f = failPass(s, p.qty, p.entry).fail; return `<tr><td>${pn(s)}</td><td class="${p.qty > 0 ? 'g' : 'r'}">${p.qty > 0 ? '' : '−'}${fmt(Math.abs(p.qty), unitsDec(s))}</td><td>${usd(Math.abs(p.qty) * mkp)}</td><td>${fp(s, p.entry)}</td><td>${fp(s, mkp)}</td><td class="${u >= 0 ? 'g' : 'r'}">${u >= 0 ? '+' : ''}${usd(u)}</td><td class="r">${isFinite(f) && f > 0 ? fp(s, f) : 'N/A'}</td><td>${usd(p.funding)}</td><td>${p.tp ? fp(s, p.tp) : `<button class="v-btn" data-addtp="${s}">+ TP</button>`}</td><td>${p.sl ? fp(s, p.sl) : `<button class="v-btn" data-addsl="${s}">+ SL</button>`}</td><td><button class="v-btn" data-close="${s}">Close</button></td></tr>`; }).join('') + `</table>`;
    if (tab === 'ord') body = `<table><tr><th>Time</th><th>Market</th><th>Type</th><th>Side</th><th>Size</th><th>Price</th><th>Reduce Only</th><th></th></tr>` +
      S.orders.map(o => `<tr><td>${etStr(o.t)}</td><td>${pn(o.s)}</td><td>${o.reduce && o.tag ? (o.tag === 'TP' ? 'Take Profit' : 'Stop Loss') : o.scale ? 'Limit (scale)' : o.type[0].toUpperCase() + o.type.slice(1)}</td><td class="${o.side > 0 ? 'g' : 'r'}">${o.side > 0 ? 'Buy' : 'Sell'}</td><td>${fmt(o.qty, unitsDec(o.s))}</td><td>${fp(o.s, o.px)}</td><td>${o.reduce ? 'Yes' : 'No'}</td><td><button class="v-btn" data-cancel="${o.id}">Cancel</button></td></tr>`).join('') + `</table>`;
    if (tab === 'fill') body = `<table><tr><th>Time</th><th>Market</th><th>Side</th><th>Size</th><th>Price</th><th>Value</th><th>Fee</th><th>Closed PnL</th><th>Reason</th></tr>` +
      S.fills.slice(0, 200).map(f => `<tr><td>${etStr(f.t)}</td><td>${pn(f.s)}</td><td class="${f.side === 'Buy' ? 'g' : 'r'}">${f.side}</td><td>${fmt(f.qty, unitsDec(f.s))}</td><td>${fp(f.s, f.px)}</td><td>${usd(f.qty * f.px)}</td><td>${usd(f.fee)}${f.taker ? '' : ' (maker)'}</td><td>${f.realized ? usd(f.realized) : '-'}</td><td class="m">${f.why}</td></tr>`).join('') + `</table>`;
    if (tab === 'olog') body = `<table><tr><th>Time</th><th>Market</th><th>Type</th><th>Side</th><th>Size</th><th>Price</th><th>Status</th></tr>` +
      (S.ordLog || []).slice(0, 200).map(o => `<tr><td>${etStr(o.tLog)}</td><td>${pn(o.s)}</td><td>${o.tag ? (o.tag === 'TP' ? 'Take Profit' : 'Stop Loss') : o.type}</td><td class="${o.side > 0 ? 'g' : 'r'}">${o.side > 0 ? 'Buy' : 'Sell'}</td><td>${fmt(o.qty, unitsDec(o.s))}</td><td>${fp(o.s, o.px)}</td><td class="m">${o.status}</td></tr>`).join('') + `</table>`;
    if (tab === 'tr') body = `<table><tr><th>Closed</th><th>Market</th><th>Side</th><th>Size</th><th>Entry</th><th>Exit</th><th>Gross</th><th>Fees</th><th>Funding</th><th>Net PnL</th><th>Exit by</th></tr>` +
      S.trades.slice(0, 200).map(x => `<tr><td>${etStr(x.tOut)}</td><td>${pn(x.s)}</td><td>${x.side}</td><td>${fmt(x.qty, unitsDec(x.s))}</td><td>${fp(x.s, x.entry)}</td><td>${fp(x.s, x.exit)}</td><td>${usd(x.gross)}</td><td>${usd(-x.fees)}</td><td>${usd(x.funding)}</td><td class="${x.net >= 0 ? 'g' : 'r'}">${usd(x.net)}</td><td class="m">${x.why}</td></tr>`).join('') + `</table>`;
    if (tab === 'fund') body = `<table><tr><th>Time</th><th>Market</th><th>Size</th><th>Rate</th><th>Payment</th></tr>` +
      (S.fundLog || []).slice(0, 200).map(f => `<tr><td>${etStr(f.t)}</td><td>${pn(f.s)}</td><td>${fmt(f.size, unitsDec(f.s))}</td><td>${fmt(f.rate * 100, 6)}%</td><td class="${f.pay >= 0 ? 'g' : 'r'}">${usd(f.pay)}</td></tr>`).join('') + `</table>`;
    if (tab === 'acct') body = `<div style="padding:8px 16px;max-width:620px">${acctHTML(false)}<div class="v-row" style="margin-top:8px"><button class="v-btn" id="vt-csv">Export trades (CSV)</button><button class="v-btn" id="vt-new2">New account</button></div></div>`;
    return `<div class="v-tabs">${tabs.map(([k, n]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`).join('')}</div><div class="v-tbl">${body}</div>`;
  }
  let lastHTML = '', lastBottom = '', focusId = null;
  function render() {
    if (!S) { tk.innerHTML = `<div class="v-h"><span>⛰ MOUNT HSUI SOAN</span></div><div class="v-sec"><button class="v-go b" id="vt-new">Set up Vest account</button></div>`; bt.innerHTML = ''; bind(); return; }
    const ae = document.activeElement; focusId = ae && ae.id && tk.contains(ae) ? ae.id : null; const selS = ae?.selectionStart;
    const html = ticketHTML(); if (html !== lastHTML) { tk.innerHTML = html; lastHTML = html;
      if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); try { el.setSelectionRange(selS, selS); } catch (e) {} } } }
    const bh = bottomHTML(); if (bh !== lastBottom) { bt.innerHTML = bh; lastBottom = bh; } bind(); syncLines();
  }
  function bind() {
    const $ = id => document.getElementById(id);
    const set = (k, v) => { S.ui[k] = v; save(); };
    const rr = () => { lastHTML = ''; render(); };
    tk.querySelectorAll('[data-type]').forEach(b => b.onclick = () => { set('type', b.dataset.type); if (b.dataset.type === 'limit' && !S.ui.px) S.ui.px = lastPx[sym()]?.px; rr(); });
    if ($('vt-lev')) $('vt-lev').onclick = levModal;
    if ($('vt-amt')) $('vt-amt').oninput = e => { set('amt', e.target.value); render(); };
    if ($('vt-unit')) $('vt-unit').onclick = () => { const s = sym(); const px = lastPx[s]?.px; const a = Number(S.ui.amt); const toUsd = S.ui.amtUsd === false;
      if (a > 0 && px) S.ui.amt = toUsd ? String(+(a * px).toFixed(2)) : String(roundU(s, a / px)); set('amtUsd', toUsd); rr(); };
    const setPct = pc => { const s = sym(); const t = replayT() ?? lastPx[s]?.t; const usdV = tradingPower(s, t) * pc / 100; const px = lastPx[s]?.px;
      S.ui.amt = S.ui.amtUsd !== false ? String(Math.floor(usdV * 100) / 100) : String(px ? roundU(s, usdV / px) : 0); save(); rr(); };
    tk.querySelectorAll('[data-pct]').forEach(b => b.onclick = () => setPct(+b.dataset.pct));
    if ($('vt-pct')) { $('vt-pct').oninput = e => { $('vt-pctv').textContent = e.target.value + '%'; }; $('vt-pct').onchange = e => setPct(+e.target.value); }
    if ($('vt-px')) $('vt-px').oninput = e => { set('px', e.target.value); render(); };
    if ($('vt-mid')) $('vt-mid').onclick = () => { set('px', lastPx[sym()]?.px); rr(); };
    for (const [id, k] of [['vt-ss', 'sStart'], ['vt-se', 'sEnd'], ['vt-sn', 'sN'], ['vt-tp', 'tp'], ['vt-sl', 'sl']]) if ($(id)) $(id).oninput = e => { set(k, e.target.value); render(); };
    if ($('vt-tpsl')) $('vt-tpsl').onchange = e => { set('tpsl', e.target.checked); rr(); };
    if ($('vt-red')) $('vt-red').onchange = e => { set('reduce', e.target.checked); rr(); };
    if ($('vt-tif')) $('vt-tif').onchange = e => { set('tif', e.target.value); rr(); };
    if ($('vt-buy')) $('vt-buy').onclick = () => place(1);
    if ($('vt-sell')) $('vt-sell').onclick = () => place(-1);
    for (const id of ['vt-new', 'vt-new2']) if ($(id)) $(id).onclick = setupModal;
    if ($('vt-fund')) $('vt-fund').onclick = () => { const a = S.acct; newAccount({ type: 'funded', size: a.start, tgt: 0, dd: a.dd, dll: a.dll }); rr(); };
    if ($('vt-csv')) $('vt-csv').onclick = () => { const rows = [['closed_et', 'market', 'side', 'size', 'entry', 'exit', 'gross', 'fees', 'funding', 'net', 'exit_by']].concat(S.trades.map(x => [etStr(x.tOut).replace(',', ''), x.s, x.side, x.qty, x.entry, x.exit, x.gross.toFixed(2), x.fees.toFixed(2), x.funding.toFixed(2), x.net.toFixed(2), x.why]));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' })); a.download = 'Mount Hsui Soan trades.csv'; a.click(); };
    bt.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { set('tab', b.dataset.tab); lastBottom = ''; render(); });
    bt.querySelectorAll('[data-close]').forEach(b => b.onclick = () => closePos(b.dataset.close));
    bt.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => { const o = S.orders.find(x => x.id === +b.dataset.cancel); if (o) logOrder(o, 'Cancelled', replayT() ?? lastPx[o.s]?.t); S.orders = S.orders.filter(x => x.id !== +b.dataset.cancel);
      for (const [s, p] of Object.entries(S.pos)) { p.tp = S.orders.find(x => x.s === s && x.tag === 'TP')?.px ?? null; p.sl = S.orders.find(x => x.s === s && x.tag === 'SL')?.px ?? null; } save(); lastBottom = ''; rr(); });
    const addBr = (s, kind) => { const p = S.pos[s]; if (!p) return; const d = Math.max(mk(s).tick * 8, (S.marks[s] ?? p.entry) * 0.002); const side = Math.sign(p.qty); const mkp = S.marks[s] ?? p.entry;
      const tp = kind === 'tp' ? mkp + side * d : p.tp; const sl = kind === 'sl' ? mkp - side * d : p.sl; setBrackets(s, tp, sl); save(); lastBottom = ''; rr(); toast((kind === 'tp' ? 'Take profit' : 'Stop loss') + ' added — drag its line on the chart to move it.'); };
    document.querySelectorAll('[data-addtp]').forEach(b => b.onclick = () => addBr(b.dataset.addtp, 'tp'));
    document.querySelectorAll('[data-addsl]').forEach(b => b.onclick = () => addBr(b.dataset.addsl, 'sl'));
  }
  document.addEventListener('keydown', ev => {
    const tg = (ev.target?.tagName || '').toLowerCase(); if (tg === 'input' || tg === 'textarea' || tg === 'select' || ev.target?.isContentEditable || !ev.shiftKey || !S) return;
    const k = ev.key.toLowerCase();
    if (k === 'b') { ev.preventDefault(); place(1); } else if (k === 's') { ev.preventDefault(); place(-1); } else if (k === 'c') { ev.preventDefault(); closePos(sym()); }
  }, true);


  // ---------- TradingView-style order lines (solid order line, draggable TP/SL with $ result, shaded zones)
  const olCss = document.createElement('style');
  olCss.textContent = `
  #vol{position:absolute;inset:0;pointer-events:none;z-index:5;overflow:hidden;font:12px Cardo,Georgia,serif}
  #vol .ln{position:absolute;left:0;height:0;border-top:1px solid}
  #vol .zone{position:absolute;left:0}
  #vol .tag{position:absolute;display:flex;align-items:center;gap:6px;transform:translateY(-50%);pointer-events:auto;white-space:nowrap}
  #vol .pill{border-radius:11px;padding:2px 10px;font-weight:700;color:#fff}
  #vol .box{display:flex;align-items:center;border:1px solid;border-radius:3px;background:#0b0b0d;height:20px;padding:0 8px 0 4px;gap:6px;cursor:ns-resize;clip-path:polygon(0 0,calc(100% - 7px) 0,100% 50%,calc(100% - 7px) 100%,0 100%)}
  #vol .box .grip{opacity:.7;letter-spacing:-2px;margin-right:2px}
  #vol .box .sep{width:1px;align-self:stretch;margin:3px 0;background:currentColor;opacity:.4}
  #vol .x{width:18px;height:18px;border-radius:50%;border:1px solid;display:flex;align-items:center;justify-content:center;cursor:pointer;background:#0b0b0d;font-size:13px;line-height:1}
  #vol .stub{border:1px solid #555;color:#999;border-radius:3px;background:#0b0b0d;height:18px;padding:0 8px 0 4px;display:flex;align-items:center;gap:4px;cursor:ns-resize;clip-path:polygon(0 0,calc(100% - 7px) 0,100% 50%,calc(100% - 7px) 100%,0 100%)}
  #vol .ax{position:absolute;transform:translateY(-50%);padding:1px 5px;color:#fff;font-size:11px;border-radius:2px;pointer-events:none}
  `;
  document.head.appendChild(olCss);
  let olRoot = null, drag = null;
  const BLUE = '#2962ff', TPC = '#26a69a', SLC = '#f39c12';
  function olGeom() {
    try { const R = chart().renderer.renderer; const pane = R.paneAtY(5); if (!pane || !R.coords || !R.plot) return null;
      return { R, pane, plot: R.plot, w: R.plot.clientWidth - (pane.bounds.rightAxis || 64), axisW: pane.bounds.rightAxis || 64, h: pane.bounds.height,
        y: p => R.coords.priceToY(p, pane.scale, pane.bounds) + (pane.bounds.top || 0), p: y => R.coords.yToPrice(y - (pane.bounds.top || 0), pane.scale, pane.bounds) }; } catch (e) { return null; }
  }
  const snap = (s, p) => { const t = mk(s).tick; return Math.round(p / t) * t; };
  const bracketPnl = (s, side, qty, entryPx, px) => side * (px - entryPx) * qty - fee(s, qty, px, true);
  function olItems() { // build the list of things to draw for the chart symbol
    const s = sym(); const out = [];
    for (const o of S.orders.filter(o => o.s === s && !o.reduce)) out.push({ kind: 'order', o, s, side: o.side, qty: o.qty, px: o.px, tp: o.tp, sl: o.sl });
    const p = S.pos[s];
    if (p) { const tpO = S.orders.find(o => o.s === s && o.tag === 'TP'), slO = S.orders.find(o => o.s === s && o.tag === 'SL');
      out.push({ kind: 'pos', s, side: Math.sign(p.qty), qty: Math.abs(p.qty), px: p.entry, tp: tpO?.px ?? null, sl: slO?.px ?? null, p, tpO, slO }); }
    return out;
  }
  function setItemBracket(it, which, price) {
    const s = it.s;
    if (it.kind === 'order') { it.o[which] = price; }
    else { const p = S.pos[s]; const tp = which === 'tp' ? price : (S.orders.find(o => o.s === s && o.tag === 'TP')?.px ?? null); const sl = which === 'sl' ? price : (S.orders.find(o => o.s === s && o.tag === 'SL')?.px ?? null); setBrackets(s, tp, sl); }
  }
  // Bracket check: pending orders are checked against their own order price. An open position is checked against the CURRENT market
  // price, so a stop loss can be moved past entry into profit (breakeven / locked profit) as long as it stays on the right side of the market.
  function validBracket(it, which, price) { const up = it.side > 0; const ref = it.kind === 'pos' ? (S.marks[it.s] ?? lastPx[it.s]?.px ?? it.px) : it.px; return which === 'tp' ? (up ? price > ref : price < ref) : (up ? price < ref : price > ref); }
  function startDrag(ev, it, what) {
    ev.preventDefault(); ev.stopPropagation(); const g = olGeom(); if (!g) return;
    drag = { it, what, pid: ev.pointerId }; ev.target.setPointerCapture?.(ev.pointerId);
    const move = e => { if (!drag) return; const r = g.plot.getBoundingClientRect(); let price = snap(it.s, g.p(e.clientY - r.top));
      if (what === 'order') { const lp = lastPx[it.s]?.px; if (lp != null && (it.side > 0 ? price >= lp : price <= lp)) return; it.o.px = price; }
      else { if (!validBracket(it, what, price)) return; setItemBracket(it, what, price); }
      drawOL(); };
    const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); if (!drag) return;
      const it2 = drag.it, w = drag.what; drag = null; save(); lastHTML = ''; lastBottom = ''; render();
      const px = w === 'order' ? it2.o.px : (it2.kind === 'order' ? it2.o[w] : (w === 'tp' ? S.orders.find(o => o.s === it2.s && o.tag === 'TP')?.px : S.orders.find(o => o.s === it2.s && o.tag === 'SL')?.px));
      if (px != null) toast((w === 'order' ? 'Order' : w === 'tp' ? 'Take profit' : 'Stop loss') + ' set to ' + fp(it2.s, px)); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
  }
  function el(tag, cls, css, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (css) e.style.cssText = css; if (html != null) e.innerHTML = html; return e; }
  let olSig = '';
  function drawOL() {
    if (!S) return; const g = olGeom(); if (!g) return;
    if (!olRoot || !olRoot.isConnected) { olRoot = el('div'); olRoot.id = 'vol'; g.plot.appendChild(olRoot); if (getComputedStyle(g.plot).position === 'static') g.plot.style.position = 'relative'; }
    const items = olItems(); const s = sym();
    const failLines = []; const p = S.pos[s];
    if (p && S.acct.status === 'active') { const fpp = failPass(s, p.qty, p.entry); if (isFinite(fpp.fail) && fpp.fail > 0) failLines.push([fpp.fail, '#ff3b30', 'Fail Price']); if (fpp.pass != null && isFinite(fpp.pass)) failLines.push([fpp.pass, '#4cd964', 'Est. Pass Price']); }
    const sig = JSON.stringify([items.map(i => [i.kind, i.side, i.qty, i.px, i.tp, i.sl]), failLines, Math.round(g.y(lastPx[s]?.px || 0)), Math.round(g.y((lastPx[s]?.px || 0) * 1.01)), g.w, g.h, S.marks[s]]);
    if (sig === olSig && !drag) return; olSig = sig;
    olRoot.innerHTML = '';
    const W = g.w, tagX = Math.max(60, W * 0.55);
    const inView = y => y > -30 && y < g.h + 30;
    const line = (y, col, style, wpx = 1) => { if (!inView(y)) return; olRoot.appendChild(el('div', 'ln', `top:${y}px;width:${W}px;border-top:${wpx}px ${style} ${col}`)); };
    const axis = (y, col, txt) => { if (!inView(y)) return; olRoot.appendChild(el('div', 'ax', `top:${y}px;left:${W + 2}px;background:${col}`, txt)); };
    for (const [px, col, txt] of failLines) { const y = g.y(px); line(y, col, 'dashed'); if (inView(y)) olRoot.appendChild(el('div', 'tag', `top:${y}px;left:${W - 130}px;pointer-events:none`, `<span class="box" style="color:${col};border-color:${col};cursor:default">${txt}</span>`)); axis(y, col, fp(s, px)); }
    for (const it of items) {
      const yE = g.y(it.px); const isOrd = it.kind === 'order';
      const sideCol = isOrd ? BLUE : (it.side > 0 ? TPC : '#ef5350');
      // shaded zones
      for (const [which, col] of [['tp', 'rgba(38,166,154,.10)'], ['sl', 'rgba(243,156,18,.10)']]) { const v = it[which]; if (v == null) continue; const y2 = g.y(v); const t = Math.min(yE, y2), hh = Math.abs(y2 - yE); olRoot.appendChild(el('div', 'zone', `top:${t}px;height:${hh}px;width:${W}px;background:${col}`)); }
      // TP / SL lines with $ result
      for (const [which, col] of [['tp', TPC], ['sl', SLC]]) {
        const v = it[which]; if (v == null) continue; const y = g.y(v); line(y, col, 'dotted'); axis(y, col, fp(s, v));
        if (!inView(y)) continue;
        const pnl = bracketPnl(s, it.side, it.qty, it.px, v);
        const t = el('div', 'tag', `top:${y}px;left:${tagX}px`);
        const x = el('span', 'x', `color:${col};border-color:${col}`, '−'); x.title = 'Remove ' + which.toUpperCase();
        x.onclick = e => { e.stopPropagation(); setItemBracket(it, which, null); save(); lastHTML = ''; lastBottom = ''; render(); olSig = ''; drawOL(); };
        const bx = el('span', 'box', `color:${col};border-color:${col}`, `<span class="grip">⠿</span>${fmt(it.qty, unitsDec(s))}<span class="sep"></span>${pnl >= 0 ? '+' : ''}${fmt(pnl, 2)} USD`);
        bx.onpointerdown = e => startDrag(e, it, which); t.append(x, bx); olRoot.appendChild(t);
      }
      // the order / position line (solid)
      line(yE, sideCol, 'solid', 1); axis(yE, sideCol, fp(s, it.px));
      if (inView(yE)) {
        const t = el('div', 'tag', `top:${yE}px;left:${tagX - 90}px`);
        const x = el('span', 'x', `color:${sideCol};border-color:${sideCol}`, isOrd ? '−' : '×'); x.title = isOrd ? 'Cancel order' : 'Close position';
        x.onclick = e => { e.stopPropagation(); if (isOrd) { logOrder(it.o, 'Cancelled', replayT() ?? lastPx[s]?.t); S.orders = S.orders.filter(o => o !== it.o); save(); lastHTML = ''; lastBottom = ''; render(); } else closePos(s); olSig = ''; drawOL(); };
        if (isOrd) {
          const pill = el('span', 'pill', `background:${it.side > 0 ? BLUE : '#d2392b'}`, it.side > 0 ? 'Buy' : 'Sell');
          const bx = el('span', 'box', `color:${sideCol};border-color:${sideCol}`, `<span class="grip">⠿</span>${fmt(it.qty, unitsDec(s))}<span class="sep"></span>Limit`);
          bx.onpointerdown = e => startDrag(e, it, 'order'); t.append(x, pill, bx);
        } else {
          const u = upnl(s, it.p);
          const bx = el('span', 'box', `color:${u >= 0 ? TPC : '#ef5350'};border-color:${sideCol};cursor:default`, `${it.side > 0 ? 'Long' : 'Short'} ${fmt(it.qty, unitsDec(s))}<span class="sep"></span>PnL ${u >= 0 ? '+' : ''}${fmt(u, 2)} USD`);
          t.append(x, bx);
        }
        olRoot.appendChild(t);
        // TP / SL stubs to drag out (only when not set yet)
        for (const [which, dy] of [['tp', -1], ['sl', 1]]) {
          if (it[which] != null) continue;
          const st = el('div', 'tag', `top:${yE + dy * 24}px;left:${tagX + 40}px`);
          const sb = el('span', 'stub', '', `<span class="grip">⠿</span>${which.toUpperCase()}`); sb.title = 'Drag to set ' + (which === 'tp' ? 'take profit' : 'stop loss');
          sb.onpointerdown = e => startDrag(e, it, which); st.appendChild(sb); olRoot.appendChild(st);
        }
      }
    }
  }
  (function olLoop() { try { if (S && !document.hidden) drawOL(); } catch (e) {} requestAnimationFrame(olLoop); })();

  // brand
  try { if (typeof ZTHEMES !== 'undefined') ZTHEMES.gold.brand = '⛰ MOUNT HSUI SOAN · VEST SIM'; } catch (e) {}
  document.title = 'Mount Hsui Soan — Vest sim';
  setInterval(() => { if (document.hidden) return; const b = document.querySelector('#replay .brand'); if (b && !b.textContent.includes('HSUI')) b.textContent = '⛰ MOUNT HSUI SOAN · VEST SIM'; if (S && !busy && syncLines()) { lastHTML = ''; render(); } tick(); }, 400);
  if (S) { if (S.ui.type === 'stop') S.ui.type = 'market'; if (S.ui.amt == null) { S.ui.amt = ''; S.ui.amtUsd = true; } }
  if (!S) setupModal();
  render();
  window.__vest = { state: () => S, place, closePos, equity, lastPx: () => lastPx, newAccount, render };
})();
