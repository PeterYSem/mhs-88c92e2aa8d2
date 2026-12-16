// Chart size controls (v4): expand button hides all chrome so the chart fills the screen;
// small edge tabs collapse/restore the replay bar, chart toolbars, trade ticket and bottom panel one by one.
// State lives only in the new localStorage key 'zhuge:layout:v4'. Nothing else in storage is read or written.
(function () {
  const KEY = 'zhuge:layout:v4';
  let L = { expand: false, replay: false, top: false, draw: false, bottom: false, ticket: false, orders: false };
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && typeof s === 'object') for (const k in L) if (typeof s[k] === 'boolean') L[k] = s[k]; } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(L)); } catch (e) {} };

  const css = document.createElement('style');
  css.textContent = `
  body.zl-replay #replay{display:none!important}
  body.zl-top .vela-widget-topbar{display:none!important}
  body.zl-draw .vela-ws-toolbar{display:none!important}
  body.zl-bottom .vela-widget-bottombar{display:none!important}
  body.zl-ticket #vtk{display:none!important}
  body.zl-orders #vbt{display:none!important}
  .zl-btn{position:fixed;z-index:60;display:flex;align-items:center;justify-content:center;padding:0;margin:0;
    background:rgba(20,17,10,.82);border:1px solid #7a6428;color:#f3d77a;cursor:pointer;font:14px system-ui,Segoe UI,sans-serif;line-height:1;
    -webkit-tap-highlight-color:transparent;touch-action:manipulation;box-shadow:0 1px 4px rgba(0,0,0,.5)}
  .zl-btn:active{background:#2a2310}
  #zl-expand{width:36px;height:36px;border-radius:8px;font-size:19px}
  .zl-tab{font-size:15px;opacity:.85}
  .zl-tab.zl-h{width:44px;height:18px;border-radius:0 0 6px 6px}
  .zl-tab.zl-hu{width:44px;height:18px;border-radius:6px 6px 0 0}
  .zl-tab.zl-v{width:18px;height:44px;border-radius:6px 0 0 6px}
  .zl-tab.zl-vr{width:18px;height:44px;border-radius:0 6px 6px 0}
  `;
  document.head.appendChild(css);

  const mk = (id, cls, title) => { const b = document.createElement('button'); b.id = id; b.className = 'zl-btn ' + cls; b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); document.body.appendChild(b); return b; };
  const B = {
    expand: mk('zl-expand', '', 'Bigger chart: hide everything around the chart (tap again to bring it back)'),
    replay: mk('zl-replay', 'zl-tab zl-h', 'Hide / show the replay bar'),
    top: mk('zl-top', 'zl-tab zl-h', 'Hide / show the chart toolbar'),
    draw: mk('zl-draw', 'zl-tab zl-vr', 'Hide / show the drawing tools'),
    bottom: mk('zl-bottom', 'zl-tab zl-hu', 'Hide / show the bottom bar'),
    ticket: mk('zl-ticket', 'zl-tab zl-v', 'Hide / show the trade panel'),
    orders: mk('zl-orders', 'zl-tab zl-hu', 'Hide / show the positions / orders panel'),
  };
  const toggle = k => { L[k] = !L[k]; save(); apply(); };
  for (const k in B) B[k].addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); toggle(k); });

  const rect = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return (r.width > 0 && r.height > 0) ? r : null; };
  const place = (b, x, y, show) => { b.style.display = show ? 'flex' : 'none'; if (show) { b.style.left = Math.round(x) + 'px'; b.style.top = Math.round(y) + 'px'; } };
  const clamp = (v, a, z) => Math.max(a, Math.min(z, v));

  function apply() {
    const b = document.body, X = L.expand;
    b.classList.toggle('zl-expand', X);
    b.classList.toggle('zl-replay', X || L.replay);
    b.classList.toggle('zl-top', X || L.top);
    b.classList.toggle('zl-draw', X || L.draw);
    b.classList.toggle('zl-bottom', X || L.bottom);
    b.classList.toggle('zl-ticket', X || L.ticket);
    b.classList.toggle('zl-orders', X || L.orders);
    requestAnimationFrame(() => { position(); setTimeout(position, 150); });
  }

  function position() {
    const vw = window.innerWidth, vh = window.innerHeight, X = L.expand;
    const ws = rect('#workspace'), rp = rect('#replay'), tb = rect('.vela-widget-topbar'), dt = rect('.vela-ws-toolbar');
    const bb = rect('.vela-widget-bottombar'), tk = rect('#vtk'), bt = rect('#vbt'), cell = rect('.vela-cell');
    // expand button: top-right corner of the chart area (left of the price scale), always visible
    const right = cell ? cell.right : (ws ? ws.right : vw), top = cell ? cell.top : (ws ? ws.top : 0);
    place(B.expand, clamp(right - 64 - 36, 2, vw - 38), top + 30, true);
    B.expand.textContent = X ? '⤡' : '⤢';
    B.expand.style.opacity = X ? '0.7' : '1';
    // replay bar tab (top center)
    place(B.replay, vw / 2 - 22, rp ? rp.bottom - 1 : 0, !X);
    B.replay.textContent = L.replay ? '▾' : '▴';
    // chart toolbar tab
    const cx = cell ? (cell.left + cell.right) / 2 : vw / 2;
    place(B.top, cx - 22 + 40, tb ? tb.bottom - 1 : (rp ? rp.bottom : 0), !X);
    B.top.textContent = L.top ? '▾' : '▴';
    // drawing toolbar tab (left edge, mid height)
    const midY = cell ? cell.top + (cell.bottom - cell.top) * 0.78 : vh * 0.78;
    place(B.draw, dt ? dt.right - 1 : 0, midY - 22, !X);
    B.draw.textContent = L.draw ? '▸' : '◂';
    // chart bottom bar tab
    place(B.bottom, cx - 22 + 40, bb ? bb.top - 17 : (ws ? ws.bottom - 17 : vh - 17), !X);
    B.bottom.textContent = L.bottom ? '▴' : '▾';
    // trade ticket tab (right edge)
    const tkMid = tk ? (tk.top + tk.bottom) / 2 : (ws ? (ws.top + ws.bottom) / 2 : vh / 2);
    place(B.ticket, tk ? tk.left - 17 : vw - 18, tkMid - 22 + 40, !X);
    B.ticket.textContent = L.ticket ? '◂' : '▸';
    // bottom panel tab
    const hasBt = !!document.getElementById('vbt') && (bt || L.orders);
    place(B.orders, vw / 2 - 22, bt ? bt.top - 17 : vh - 18, !X && !!hasBt);
    B.orders.textContent = L.orders ? '▴' : '▾';
  }

  let pend = false;
  const schedule = () => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; position(); }); };
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', () => setTimeout(schedule, 200));
  setInterval(schedule, 1000);
  const start = () => { apply(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.__zhLayout = { get: () => ({ ...L }), set: (k, v) => { L[k] = !!v; save(); apply(); } };
})();
