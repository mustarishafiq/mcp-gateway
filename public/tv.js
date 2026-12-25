// The live display for a TV. Every moving light is a real tool call.
import { burst, calm, chip, h, hubMini, icon, plug, s } from './visual.js';

const $tv = document.getElementById('tv');
const num = new Intl.NumberFormat('en-MY');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const duration = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const ago = (t) => { const m = Math.floor((Date.now() - t) / 60e3); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`; };

async function load() {
  const res = await fetch('/api/tv', { cache: 'no-store' });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error('unavailable');
  return res.json();
}

// ---------- Connecting a TV ----------

async function pair() {
  const tiles = h('div.code', { role: 'status' }), note = h('p.pair-note');
  const cable = h('i.gap', { 'aria-hidden': 'true' });
  $tv.className = 'pair';
  $tv.replaceChildren(h('main', h('div.pair-art', { 'aria-hidden': 'true' }, h('span.set', icon('chart')), cable, hubMini()),
    h('h1', 'Connect this screen'), tiles,
    h('ol', h('li', 'On your phone or computer, open ', h('b', location.host)), h('li', 'Go to ', h('b', 'Log'), ', then ', h('b', 'TV display')), h('li', 'Enter this code')), note));
  for (let until = 0; ;) {
    try {
      if (Date.now() > until) {
        const res = await fetch('/api/tv/code', { method: 'POST' }), x = await res.json();
        if (!res.ok) throw new Error(x.error);
        until = Date.now() + (x.seconds - 5) * 1000;
        tiles.setAttribute('aria-label', x.code.split('').join(' '));
        tiles.replaceChildren(...[...x.code].map((c, i) => h(`span.hue-${i}`, { 'aria-hidden': 'true', vars: { '--i': i } }, c)));
      }
      note.textContent = 'Waiting for the code. This screen continues by itself.';
      await wait(3000);
      const data = await load();
      if (data) { cable.classList.add('joined'); burst(cable); await wait(calm ? 0 : 1300); return data; }
    } catch (e) { note.textContent = e.message === 'unavailable' || e instanceof TypeError ? 'Cannot reach the gateway. Trying again.' : e.message; await wait(8000); }
  }
}

// ---------- Rolling number ----------

function odometer() {
  const el = h('b.odo', { role: 'img' });
  let size = 0;
  el.set = (n) => {
    const text = num.format(n);
    el.setAttribute('aria-label', text);
    if (text.length !== size) {
      size = text.length;
      el.replaceChildren(...[...text].map((c) => (/\d/.test(c) ? h('span.reel', h('i', Array.from({ length: 10 }, (_, d) => h('u', String(d))))) : h('span', c))));
      el.offsetWidth; // Start the reels from zero.
    }
    [...text].forEach((c, i) => { if (/\d/.test(c)) el.children[i].firstChild.style.setProperty('--d', c); });
  };
  return el;
}

// ---------- The display ----------

function display(first) {
  let data = first, nodes = {}, limit = 0;
  const calls = new Map();

  const total = odometer(), hub = h('div.hub', h('div.lights', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), total, h('span', 'calls in 24 hours'));
  const systems = h('div.side.systems'), apps = h('div.side.apps');
  const svg = s('svg', { class: 'cables', 'aria-hidden': 'true' }), canvas = h('canvas', { 'aria-hidden': 'true' });
  const stage = h('div.stage', svg, canvas, systems, h('div.core', hub), apps);
  const feed = h('ul.feed'), track = h('div.track'), quiet = h('p.quiet');
  const status = h('span.status', { role: 'status' }), clock = h('time.clock'), date = h('span.date');
  const rate = h('b'), speed = h('b');
  const full = document.fullscreenEnabled && h('button', { type: 'button', onclick: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) }, icon('out'), 'Full screen');

  $tv.className = 'live';
  $tv.replaceChildren(
    h('header', h('div.brand', hubMini(), h('h1', data.workspace)), status, h('div.now', clock, date)),
    stage,
    h('section.calls', { 'aria-label': 'Latest calls' }, h('h2', 'Latest calls'), h('div.clip', feed), quiet),
    h('footer', h('div.pulse', h('div.pulse-head', h('h2', 'Last 60 minutes'), h('span.key', h('i.good'), 'Success'), h('span.key', h('i.failed'), 'Failed')), h('div.frame', track), h('div.axis', { 'aria-hidden': 'true' }, h('span', '60 min ago'), h('span', '30'), h('span', 'Now'))),
      h('dl', h('div', h('dt', 'Succeeded'), h('dd', rate)), h('div', h('dt', 'Typical time'), h('dd', speed)))),
    h('div.tools', full, h('a', { href: '/#/tv' }, icon('arrow'), 'Dashboard')));

  // ----- Numbers -----
  const numbers = () => {
    total.set(data.total);
    rate.textContent = data.total ? `${Math.floor(data.ok / data.total * 100)}%` : '–';
    speed.textContent = data.total ? duration(data.median_ms) : '–';
    quiet.textContent = data.recent.length ? '' : 'Calls appear here as soon as an AI app uses a tool.';
  };
  const bars = h('div.bars', { role: 'img' });
  track.append(bars);
  const pulse = () => {
    const max = Math.max(4, ...data.minutes.map((m) => m.ok + m.failed)), sum = data.minutes.reduce((a, m) => a + m.ok + m.failed, 0);
    bars.setAttribute('aria-label', `${sum} calls in the last 60 minutes`);
    if (!bars.children.length) bars.append(...data.minutes.map(() => h('span', h('i.failed'), h('i.good'))));
    data.minutes.forEach((m, i) => { const [bad, good] = bars.children[i].children; bad.style.setProperty('--v', m.failed / max); good.style.setProperty('--v', m.ok / max); bars.children[i].classList.toggle('some', m.ok + m.failed > 0); });
  };
  let minute = Math.floor(Date.now() / 60e3);
  const tick = () => {
    const d = new Date();
    clock.textContent = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    date.textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const m = Math.floor(d / 60e3);
    for (; minute < m; minute++) { data.minutes.shift(); data.minutes.push({ ok: 0, failed: 0 }); bars.firstChild.remove(); bars.append(h('span', h('i.failed'), h('i.good'))); if (!calm) bars.animate([{ transform: `translateX(${100 / 60}%)` }, { transform: 'none' }], { duration: 900, easing: 'ease-out' }); pulse(); }
    feed.querySelectorAll('[data-at]').forEach((e) => { e.textContent = ago(+e.dataset.at); });
    // Shift the picture by a few pixels now and then, so nothing burns into the screen.
    const step = Math.floor(d / 120e3) % 8;
    $tv.style.setProperty('--shift-x', `${[0, 2, 4, 4, 4, 2, 0, 0][step]}px`); $tv.style.setProperty('--shift-y', `${[0, 0, 0, 2, 4, 4, 4, 2][step]}px`);
  };

  // ----- Feed -----
  const item = (c) => {
    const sys = data.systems.find((x) => x.id === c.system_id) ?? { name: c.system_name, hue: 0 };
    const li = h('li', { 'data-state': c.ok === undefined ? 'busy' : c.ok ? 'ok' : 'bad' }, h('div.pairing', chip(c.app), plug(sys)), h('div.what', h('b', c.tool.replace(/_/g, ' ')), h('span', `${c.app}, ${sys.name}`)),
      h('div.result', h('em', c.ok === undefined ? 'Working' : c.ok ? 'Success' : 'Failed'), h('span', c.ok === undefined ? '' : { 'data-at': c.at }, c.ok === undefined ? '' : ago(c.at))));
    li.finish = (r) => { li.dataset.state = r.ok ? 'ok' : 'bad'; const [state, time] = li.lastChild.children; state.textContent = r.ok ? 'Success' : 'Failed'; time.dataset.at = Date.now(); time.textContent = duration(r.ms); };
    return li;
  };
  const push = (c) => {
    const li = item(c);
    feed.prepend(li); quiet.textContent = '';
    while (feed.children.length > 12) feed.lastChild.remove();
    if (!calm) { feed.animate([{ transform: `translateY(${-li.offsetHeight - 10}px)` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' }); li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 520 }); }
    return li;
  };

  // ----- Map -----
  const more = (n, what) => ({ more: true, name: `${n} more ${what}` });
  const cut = (list, what) => (list.length <= limit ? list : [...list.slice(0, limit - 1), more(list.length - limit + 1, what)]);
  let shape = '';
  const map = () => {
    limit = innerWidth < 360 ? 3 : innerWidth < 600 ? 4 : innerWidth < innerHeight ? 6 : 7;
    const left = cut([...data.systems].sort((a, b) => b.enabled - a.enabled || b.calls - a.calls), 'systems'), right = cut(data.apps.length ? data.apps : [{ name: 'Claude', ghost: true }, { name: 'ChatGPT', ghost: true }], 'apps');
    const now = JSON.stringify([left.map((x) => [x.id ?? x.name, x.enabled, x.name]), right.map((x) => x.name)]);
    if (now !== shape) {
      const old = shape && nodes; shape = now; nodes = {};
      const build = (x, i, side) => {
        const id = side + (x.more ? '+' : x.id ?? x.name), count = h('small');
        const dot = x.more ? h('span.chip.plus', '+') : side === 's' ? plug(x, x.enabled ? '' : '.out') : chip(x.name);
        const el = h(`div.node${x.enabled === false || x.ghost ? '.off' : ''}${old && !old[id] ? '.joining' : ''}`, { vars: { '--i': i } }, dot, h('div.label', h('b', x.name), !x.more && count));
        nodes[id] = { el, dot, count, x, side };
        return el;
      };
      systems.replaceChildren(...left.map((x, i) => build(x, i, 's'))); apps.replaceChildren(...right.map((x, i) => build(x, i, 'a')));
      systems.style.setProperty('--n', left.length); apps.style.setProperty('--n', right.length);
      counts(); draw(); // Labels first: their height moves the plugs.
    } else counts();
  };
  const counts = () => {
    for (const n of Object.values(nodes)) {
      const live = (n.side === 's' ? data.systems.find((x) => x.id === n.x.id) : data.apps.find((x) => x.name === n.x.name)) ?? n.x;
      n.count.textContent = n.x.ghost ? 'Not connected yet' : live.enabled === false ? 'Turned off' : live.calls ? `${num.format(live.calls)} ${live.calls === 1 ? 'call' : 'calls'}` : 'Ready';
    }
  };

  let W = 0, H = 0, dpr = 1;
  const draw = () => {
    W = stage.offsetWidth; H = stage.offsetHeight;
    if (!W || !H) return;
    dpr = Math.min(devicePixelRatio || 1, 1920 * 1.5 / W, 2); canvas.width = W * dpr; canvas.height = H * dpr;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const rel = (e) => { let l = 0, t = 0; for (let n = e; n && n !== stage; n = n.offsetParent) { l += n.offsetLeft; t += n.offsetTop; } return { l, t, r: l + e.offsetWidth, b: t + e.offsetHeight, cx: l + e.offsetWidth / 2, cy: t + e.offsetHeight / 2 }; };
    const hubBox = rel(hub), down = getComputedStyle(stage).getPropertyValue('--flow').trim() === 'down';
    const groups = [];
    for (const side of ['s', 'a']) {
      const list = Object.values(nodes).filter((n) => n.side === side);
      list.forEach((n, i) => {
        const p = rel(n.dot), at = list.length < 2 ? 0 : i / (list.length - 1) - .5, before = side === 's';
        const a = down ? { x: p.cx, y: before ? p.b : p.t } : { x: before ? p.r : p.l, y: p.cy };
        const b = down ? { x: hubBox.cx + at * (hubBox.r - hubBox.l) * .62, y: before ? hubBox.t + 6 : hubBox.b - 6 } : { x: before ? hubBox.l + 6 : hubBox.r - 6, y: hubBox.cy + at * (hubBox.b - hubBox.t) * .62 };
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = down ? `M${a.x} ${a.y}C${a.x} ${my} ${b.x} ${my} ${b.x} ${b.y}` : `M${a.x} ${a.y}C${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}`;
        const line = s('path', { d, class: 'line' }), off = n.el.classList.contains('off');
        groups.push(s('g', { class: `cable${before && !n.x.more ? ` hue-${n.x.hue}` : ' plain'}${off ? ' off' : ''}` }, s('path', { d, class: 'shade' }), line));
        n.line = line; n.points = null;
      });
    }
    svg.replaceChildren(...groups);
    // Points from the node to the hub, sampled once so that drawing stays cheap.
    for (const n of Object.values(nodes)) { const len = n.line.getTotalLength(); n.points = Array.from({ length: 61 }, (_, i) => { const p = n.line.getPointAtLength(len * i / 60); return [p.x, p.y]; }); }
  };

  // ----- Lights -----
  const ctx = canvas.getContext('2d'), sparks = new Set();
  let frame = 0;
  const paint = (t) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const u = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    for (const x of sparks) {
      const k = Math.min(1, (t - x.t0) / x.dur);
      if (x.wave) {
        const e = 1 - (1 - k) ** 3, r = hub.offsetWidth / 2 + e * Math.min(W, H) * .5, c = r * .5;
        const hx = stage.querySelector('.core').offsetLeft + stage.querySelector('.core').offsetWidth / 2, hy = stage.querySelector('.core').offsetTop + stage.querySelector('.core').offsetHeight / 2;
        ctx.globalAlpha = (1 - k) ** 2 * .6; ctx.strokeStyle = x.color; ctx.lineWidth = (1 - k) * 7 * u + 1;
        ctx.beginPath(); ctx.moveTo(hx - r + c, hy - r);
        for (const [ax, ay, bx, by] of [[1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1], [-1, -1, 1, -1]]) ctx.arcTo(hx + ax * r, hy + ay * r, hx + bx * r, hy + by * r, c);
        ctx.closePath(); ctx.stroke();
      } else if (x.node.points) {
        const e = k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2, pts = x.node.points;
        for (let i = 13; i >= 0; i--) {
          const at = Math.max(0, e - i * .016), f = (x.toHub ? at : 1 - at) * 60, a = pts[Math.floor(f)], b = pts[Math.min(60, Math.floor(f) + 1)], m = f % 1;
          ctx.globalAlpha = i ? (1 - i / 14) * .55 : 1; ctx.fillStyle = i ? x.color : '#fff';
          ctx.beginPath(); ctx.arc(a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, (i ? 11 - i * .55 : 7) * u, 0, 7); ctx.fill();
        }
      }
      if (k >= 1) { sparks.delete(x); x.done?.(); }
    }
    ctx.globalAlpha = 1;
    frame = sparks.size ? requestAnimationFrame(paint) : 0;
  };
  const add = (x) => { sparks.add({ t0: performance.now(), ...x }); if (!frame) frame = requestAnimationFrame(paint); };
  const busy = () => calm || document.hidden || sparks.size > 60;
  const fly = (node, toHub, color) => (busy() || !node ? Promise.resolve() : new Promise((done) => add({ node, toHub, color, dur: 760, done })));
  const wave = (color) => { if (!busy()) add({ wave: true, color, dur: 1500 }); };
  const bump = (el, cls) => { el.classList.remove(cls); el.offsetWidth; el.classList.add(cls); };
  const SUN = '#ffc93c', GOOD = '#35d0ba', BAD = '#ff7d66';

  // ----- Events -----
  const find = (c) => [nodes[`a${c.app}`] ?? nodes['a+'], nodes[`s${c.system_id}`] ?? nodes['s+']];
  const begin = (c) => {
    const li = push(c), call = { li, node: null };
    if (!nodes[`a${c.app}`] && !data.apps.some((x) => x.name === c.app)) { data.apps.push({ name: c.app, calls: 0 }); map(); }
    const [app, sys] = find(c);
    call.out = (async () => {
      if (app) bump(app.el, 'hop');
      await fly(app, true, SUN);
      bump(hub, 'thump');
      await fly(sys, false, SUN);
      call.node = sys;
      if (sys && !call.over) { sys.waiting = (sys.waiting ?? 0) + 1; sys.el.classList.add('working'); }
    })();
    calls.set(c.key, call);
    call.timer = setTimeout(() => settle(call), 90_000); // The end event was missed.
    return call;
  };
  const settle = (call) => { clearTimeout(call.timer); const n = call.node; if (n && !call.over) { n.waiting--; if (!n.waiting) n.el.classList.remove('working'); } call.over = true; };
  const finish = async (c) => {
    const call = calls.get(c.key) ?? begin(c); calls.delete(c.key);
    call.li.finish(c);
    data.total++; if (c.ok) data.ok++;
    const m = data.minutes[59]; if (c.ok) m.ok++; else m.failed++;
    for (const x of [data.systems.find((y) => y.id === c.system_id), data.apps.find((y) => y.name === c.app)]) if (x) x.calls++;
    await call.out; settle(call);
    const [app, sys] = find(c), color = c.ok ? GOOD : BAD;
    if (sys) bump(sys.el, c.ok ? 'yes' : 'no');
    await fly(sys, true, color);
    wave(color); bump(hub, 'thump'); numbers(); pulse(); counts();
    if (data.total % 100 === 0) burst(hub);
    await fly(app, false, color);
    if (app) bump(app.el, c.ok ? 'yes' : 'no');
  };

  // ----- Keeping in step with the gateway -----
  let source, last = Date.now(), over = false;
  const state = (ok) => { status.textContent = ok ? 'Live' : 'Reconnecting'; status.classList.toggle('lost', !ok); };
  return new Promise((leave) => {
    const stop = () => { over = true; source?.close(); timers.forEach(clearInterval); observer.disconnect(); leave(); };
    const sync = async () => {
      try {
        const next = await load();
        if (over) return;
        if (!next) return stop();
        // Calls still travelling are counted when they land.
        const empty = !feed.children.length;
        data = next; minute = Math.floor(Date.now() / 60e3); $tv.querySelector('h1').textContent = data.workspace;
        map(); numbers(); pulse();
        if (empty) feed.append(...data.recent.map((c) => item({ ...c, at: Date.now() - c.ago * 1000 })));
      } catch { state(false); }
    };
    const connect = () => {
      source?.close(); source = new EventSource('/api/tv/stream');
      const on = (name, f) => source.addEventListener(name, (e) => { last = Date.now(); state(true); f(JSON.parse(e.data)); });
      on('beat', () => {}); on('bye', sync); on('changed', sync); on('start', begin); on('end', finish);
      source.onopen = () => sync();
      source.onerror = () => { state(false); if (source.readyState === 2) last = 0; };
    };
    const observer = new ResizeObserver(() => { map(); draw(); });
    const timers = [setInterval(tick, 1000), setInterval(sync, 60_000), setInterval(() => { if (Date.now() - last > 45_000 || source.readyState === 2) { last = Date.now(); state(false); sync(); if (!over) connect(); } }, 8000)];
    feed.append(...data.recent.map((c) => item({ ...c, at: Date.now() - c.ago * 1000 })));
    state(true); map(); numbers(); pulse(); tick(); observer.observe(stage); connect();
    document.fonts?.ready.then(draw);
  });
}

// ---------- Screen care ----------

let lock, idle;
const awake = async () => { try { if (!document.hidden && navigator.wakeLock && (!lock || lock.released)) lock = await navigator.wakeLock.request('screen'); } catch { /* Not supported on this screen */ } };
document.addEventListener('visibilitychange', awake);
const active = () => { document.body.classList.add('active'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.remove('active'), 3500); };
for (const e of ['pointermove', 'pointerdown', 'keydown']) addEventListener(e, active, { passive: true });
active(); awake();

for (;;) {
  let data;
  try { data = await load() ?? await pair(); } catch { $tv.className = 'pair'; $tv.replaceChildren(h('main', h('div.pair-art', { 'aria-hidden': 'true' }, h('span.set', icon('chart')), h('i.gap'), hubMini()), h('h1', 'Cannot reach the gateway'), h('p.pair-note', 'Trying again.'))); await wait(5000); continue; }
  await display(data);
}
