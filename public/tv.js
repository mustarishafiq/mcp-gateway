// The live display for a TV. Every moving light is a real tool call, now or in a labelled replay.
import { BAD, createScene, GOOD, HUES, SUN } from './scene.js';
import { burst, calm, chip, h, hubMini, icon, plug } from './visual.js';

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

const QUIET = 20e3, SHOW = 15e3; // How long without a call before the replay starts, and how long each side scene stays.
const spoken = (tool) => tool.replace(/_/g, ' ');
const hour = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric' }).toLowerCase();

function display(first) {
  let data = first, nodes = {}, shape = '', mode = 'live', over = false, lost = false;
  const calls = new Map(), hues = new Map(), times = [];

  const total = odometer(), hub = h('div.hub', h('div.lights', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), total, h('span', 'calls in 24 hours'));
  const back = h('canvas.sky', { 'aria-hidden': 'true' }), canvas = h('canvas.world', { 'aria-hidden': 'true' }), map = h('div.map');
  const status = h('span.status', { role: 'status' }), clock = h('time.clock'), date = h('span.date');
  const caption = h('section.caption', { 'aria-live': 'polite' }), recent = h('ul.recent', { 'aria-label': 'Latest calls' });
  const bars = h('div.bars', { role: 'img' }), axis = h('div.axis', { 'aria-hidden': 'true' }), side = h('section.panel');
  const rate = h('b'), speed = h('b');
  const full = document.fullscreenEnabled && h('button', { type: 'button', onclick: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) }, icon('out'), 'Full screen');
  const top = h('header', h('div.brand', hubMini(), h('h1', data.workspace)), status, h('div.now', clock, date));

  $tv.className = 'live';
  $tv.replaceChildren(back, canvas, map, hub, side, top, h('div.foot', caption, recent), h('footer', bars, axis, h('p.facts', h('span', rate, ' succeeded'), h('span', speed, ' typical time'))), h('div.tools', full, h('a', { href: '/#/tv' }, icon('arrow'), 'Dashboard')));
  const scene = createScene({ root: $tv, back, canvas, hub, bounds: () => ({ top: top.offsetTop + top.offsetHeight, bottom: caption.parentNode.offsetTop, side: side.offsetTop }) });

  // ----- Words and numbers -----
  const systemOf = (c) => data.systems.find((x) => x.id === c.system_id) ?? { name: c.system_name, hue: 0 };
  const say = (state, line, title, art) => {
    const id = `${title}|${art?.[0].dataset.of ?? state}`, same = caption.dataset.id === id;
    caption.dataset.state = state; caption.dataset.id = id;
    if (same) { caption.querySelector('p').replaceChildren(...line); return; }
    caption.replaceChildren(...(art ?? []), h('div', h('p', ...line), h(`h2${title.length > 26 ? '.long' : ''}`, title)));
    if (!calm) caption.lastChild.animate([{ opacity: 0, transform: 'translateY(1.2rem)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  const art = (c) => [h('div.duo', { 'aria-hidden': 'true', 'data-of': `${c.app}|${c.system_id}` }, appChip(c.app), plug(systemOf(c)))];
  const rest = () => { // Nothing is running: show the last call, or an invitation.
    const c = data.replay[0];
    if (c) say('idle', [`Last call ${ago(c.at)}. ${c.app} used ${systemOf(c).name}`], spoken(c.tool), art(c));
    else say('idle', ['Everything is ready'], 'Waiting for the first call');
  };
  const list = () => recent.replaceChildren(...data.replay.slice(1, 4).map((c) => h('li', { 'data-state': c.ok ? 'ok' : 'bad' }, plug(systemOf(c)), h('b', spoken(c.tool)), h('span', c.ok ? 'Success' : 'Failed'))));
  const numbers = () => {
    total.set(data.total);
    rate.textContent = data.total ? `${Math.floor(data.ok / data.total * 100)}%` : '–';
    speed.textContent = data.total ? duration(data.median_ms) : '–';
  };
  const skyline = () => {
    const long = mode === 'replay', src = long ? data.hours : data.minutes, max = Math.max(4, ...src.map((m) => m.ok + m.failed));
    if (bars.children.length !== src.length) bars.replaceChildren(...src.map(() => h('span', h('i.failed'), h('i.good'))));
    bars.setAttribute('aria-label', `${src.reduce((a, m) => a + m.ok + m.failed, 0)} calls in the last ${long ? '24 hours' : '60 minutes'}`);
    src.forEach((m, i) => { const [bad, good] = bars.children[i].children; bad.style.setProperty('--v', m.failed / max); good.style.setProperty('--v', m.ok / max); });
    const words = long ? ['24 hours ago', '12 hours ago', 'Now'] : ['60 min ago', '30 min ago', 'Now'];
    if (axis.textContent !== words.join('')) axis.replaceChildren(...words.map((w) => h('span', w)));
  };
  const badge = () => { status.textContent = lost ? 'Reconnecting' : mode === 'replay' ? 'Replay' : 'Live'; status.className = `status${lost ? ' lost' : mode === 'replay' ? ' replay' : ''}`; };

  // ----- Map -----
  // An app keeps the colour its name gives it, unless another app already has that one.
  const hueOf = (name) => { if (!hues.has(name)) { const used = [...hues.values()], own = [...name].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % 6; hues.set(name, [0, 1, 2, 3, 4, 5].map((i) => (own + i) % 6).find((x) => !used.includes(x)) ?? own); } return hues.get(name); };
  const appChip = (name) => { const c = chip(name); c.classList.add(`hue-${hueOf(name)}`); return c; };
  const cut = (all, limit, what) => (all.length <= limit ? all : [...all.slice(0, limit - 1), { more: true, name: `${all.length - limit + 1} more ${what}` }]);
  const arrange = () => {
    const limit = scene.wide ? (innerHeight < 480 ? 4 : 6) : innerWidth < 360 ? 3 : innerWidth < 600 ? 4 : 6;
    for (const a of [...data.apps].sort((x, y) => x.name.localeCompare(y.name))) hueOf(a.name);
    const left = cut([...data.systems].sort((a, b) => b.enabled - a.enabled || b.calls - a.calls), limit, 'systems'), right = cut(data.apps.length ? data.apps : [{ name: 'Claude', ghost: true }, { name: 'ChatGPT', ghost: true }], limit, 'apps');
    const now = JSON.stringify([left.map((x) => [x.id ?? x.name, x.enabled, x.name]).sort(), right.map((x) => x.name).sort()]);
    if (now !== shape) {
      const old = nodes; shape = now; nodes = {};
      for (const [key, group] of [['s', left], ['a', right]]) for (const x of group) {
        const id = key + (x.more ? '+' : x.id ?? x.name), count = h('small'), off = x.enabled === false || !!x.ghost;
        const el = h(`div.node.${key === 's' ? 'system' : 'app'}${off ? '.off' : ''}`, x.more ? h('span.chip.plus', '+') : key === 's' ? plug(x, x.enabled ? '' : '.out') : x.ghost ? chip(x.name) : appChip(x.name), h('div.label', h('b', x.name), !x.more && count));
        nodes[id] = { ...(old[id] ? { born: 1 } : {}), el, dot: el.firstChild, count, it: x, side: key, off, color: x.more ? '#b7d3d3' : HUES[key === 's' ? x.hue : hueOf(x.name)] };
      }
      map.replaceChildren(...Object.values(nodes).map((n) => n.el));
      for (const key of 'sa') map.style.setProperty(`--${key}`, Object.values(nodes).filter((n) => n.side === key).length);
      scene.set(Object.values(nodes));
    }
    for (const n of Object.values(nodes)) {
      const live = (n.side === 's' ? data.systems.find((x) => x.id === n.it.id) : data.apps.find((x) => x.name === n.it.name)) ?? n.it;
      n.count.textContent = n.it.ghost ? 'Not connected yet' : live.enabled === false ? 'Turned off' : live.calls ? `${num.format(live.calls)} ${live.calls === 1 ? 'call' : 'calls'}` : 'Ready';
    }
  };
  const find = (c) => [nodes[`a${c.app}`] ?? nodes['a+'], nodes[`s${c.system_id}`] ?? nodes['s+']];
  const bump = (n, cls) => { if (!n) return; n.dot.classList.remove(cls); n.dot.offsetWidth; n.dot.classList.add(cls); };

  // ----- Live calls -----
  let lastCall = Date.now(), cutShort = () => {};
  const pulse = () => { const t = Date.now(); while (times.length && t - times[0] > 20e3) times.shift(); scene.energy = Math.min(1, times.length / 14); };
  const begin = (c) => {
    lastCall = Date.now(); times.push(lastCall); pulse(); cutShort();
    if (!nodes[`a${c.app}`] && !data.apps.some((x) => x.name === c.app)) { data.apps.push({ name: c.app, calls: 0 }); arrange(); }
    const call = { c }, [app, sys] = find(c);
    if (mode === 'live') { say('busy', [`${c.app} is using ${systemOf(c).name}`], spoken(c.tool), art(c)); caption.dataset.key = c.key; }
    call.out = (async () => {
      bump(app, 'hop'); scene.flash(app, SUN, .6);
      await scene.fly(app, true, SUN); scene.wave(SUN, .35);
      await scene.fly(sys, false, SUN); scene.flash(sys, SUN, .8);
      if (sys && !call.over) { call.node = sys; sys.waiting = (sys.waiting ?? 0) + 1; sys.dot.classList.add('working'); }
    })();
    calls.set(c.key, call); call.timer = setTimeout(() => { calls.delete(c.key); settle(call); }, 90_000); // The end event was missed.
    return call;
  };
  const settle = (call) => { clearTimeout(call.timer); const n = call.node; if (n && !call.over && !--n.waiting) n.dot.classList.remove('working'); call.over = true; };
  const finish = async (c) => {
    const call = calls.get(c.key) ?? begin(c); calls.delete(c.key);
    data.total++; if (c.ok) data.ok++;
    const kind = c.ok ? 'ok' : 'failed'; data.minutes[59][kind]++; data.hours[23][kind]++;
    data.replay.unshift({ ...c, at: Date.now() }); data.replay.length = Math.min(data.replay.length, 240);
    for (const x of [data.systems.find((y) => y.id === c.system_id), data.apps.find((y) => y.name === c.app)]) if (x) x.calls++;
    await call.out; settle(call);
    const [app, sys] = find(c), color = c.ok ? GOOD : BAD;
    bump(sys, c.ok ? 'yes' : 'no'); scene.flash(sys, color);
    await scene.fly(sys, true, color);
    scene.wave(color); numbers(); skyline(); arrange(); list(); lastCall = Date.now();
    if (caption.dataset.key === c.key && mode === 'live') say(c.ok ? 'ok' : 'bad', [`${c.ok ? 'Done' : 'Failed'} in ${duration(c.ms)}. ${c.app} used ${systemOf(c).name}`], spoken(c.tool), art(c));
    if (data.total % 100 === 0) burst(hub);
    await scene.fly(app, false, color);
    bump(app, c.ok ? 'yes' : 'no'); scene.flash(app, color);
  };

  // ----- Scenes: what the screen does while nothing is being called -----
  /** Waits, unless a real call comes in. Resolves to false when it was cut short. */
  const pause = (ms, keep) => new Promise((ok) => { const t = setTimeout(() => ok(true), ms); if (!keep) cutShort = () => { clearTimeout(t); ok(false); }; });
  const enter = (name) => { $tv.dataset.scene = name; };
  const setMode = (m) => { mode = m; badge(); skyline(); if (m === 'live') { [...bars.children].forEach((b) => b.classList.remove('ahead')); rest(); } };

  const replay = async () => {
    const past = [...data.replay].reverse(), n = past.length, start = Date.now(), span = Math.min(55e3, Math.max(16e3, n * 420));
    // Half real time, half even spacing: a quiet night passes quickly, but the rhythm of the day stays.
    const marks = [[0, start - 864e5], ...past.map((c, i) => [(1 - (start - c.at) / 864e5) * .5 + (i + 1) / (n + 1) * .5, c.at]), [1, start]];
    setMode('replay'); let i = 0;
    for (let k = 0; k < 1; k = (Date.now() - start) / span) {
      while (i < n && marks[i + 1][0] <= k) {
        const c = past[i++], [app, sys] = find(c), color = c.ok ? GOOD : BAD;
        void (async () => { await scene.fly(app, true, SUN, true); await scene.fly(sys, false, SUN, true); scene.flash(sys, color, .7); await scene.fly(sys, true, color, true); scene.wave(color, .3); await scene.fly(app, false, color, true); })();
      }
      const [k0, t0] = marks[i], [k1, t1] = marks[i + 1] ?? marks[i], at = new Date(t0 + (t1 - t0) * (k1 > k0 ? Math.min(1, Math.max(0, (k - k0) / (k1 - k0))) : 1));
      const text = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase(), title = caption.querySelector('h2');
      if (caption.dataset.state !== 'replay') { say('replay', ['Replaying the last 24 hours'], text); } else title.textContent = text;
      const head = 24 - (start - at) / 36e5; [...bars.children].forEach((b, x) => b.classList.toggle('ahead', x > head));
      if (!await pause(80)) { setMode('live'); return false; }
    }
    if (!await pause(3500)) { setMode('live'); return false; }
    setMode('live'); return true;
  };

  let turn = 0;
  const toolRows = (rows, withPlug) => { const max = Math.max(1, ...rows.map((r) => r.n)); return h(`ol.rank${withPlug ? '' : '.plain'}`, rows.map((r, i) => h('li', { vars: { '--v': r.n / max, '--i': i } }, withPlug && plug(systemOf(r)), h('span', spoken(r.tool)), h('b', num.format(r.n)), h('i')))); };
  const show = async (name, keep) => {
    if (name === 'focus') {
      const top3 = data.systems.filter((x) => x.calls && nodes[`s${x.id}`]).sort((a, b) => b.calls - a.calls).slice(0, 3), x = top3[turn++ % (top3.length || 1)];
      if (!x) return true;
      const max = Math.max(1, ...x.hours.map((v) => v.ok + v.failed));
      side.replaceChildren(h('h2', x.name), h('p', `${num.format(x.calls)} ${x.calls === 1 ? 'call' : 'calls'} in 24 hours`, x.failed ? `, ${num.format(x.failed)} failed` : ', none failed'),
        h('div.hours', { 'aria-hidden': 'true' }, x.hours.map((v, i) => h('span', { vars: { '--i': i } }, h('i.failed', { vars: { '--v': v.failed / max } }), h('i.good', { vars: { '--v': v.ok / max } })))), h('h3', 'Most used'), toolRows(x.tools));
      scene.go('focus', nodes[`s${x.id}`]);
    } else {
      const best = data.hours.reduce((a, v, i) => (v.ok + v.failed > data.hours[a].ok + data.hours[a].failed ? i : a), 23), at = new Date(Date.now() - (23 - best) * 36e5), next = new Date(+at + 36e5);
      side.replaceChildren(h('div', h('h2', 'The last 24 hours'), h('dl', h('div', h('dt', 'Busiest hour'), h('dd', `${hour(at)} to ${hour(next)}`)), h('div', h('dt', 'Succeeded'), h('dd', rate.textContent)), h('div', h('dt', 'Typical time'), h('dd', speed.textContent)))), h('div', h('h3', 'Most used'), toolRows(data.tools, true)));
      scene.dial = { hours: data.hours, now: new Date().getHours() }; scene.go('day');
    }
    enter(name);
    const done = await pause(SHOW, keep);
    enter('map'); scene.go('map');
    return done;
  };
  const direct = async () => {
    let shown = Date.now();
    while (!over) {
      await wait(500);
      const quiet = Date.now() - lastCall > QUIET && !calls.size, due = Date.now() - shown > 180e3;
      if (over || document.hidden || !data.total || (!quiet && !due)) continue;
      // On a busy day the side scenes still appear every few minutes, and calls do not cut them short.
      const done = (due && !quiet) || await replay();
      if (done && !over && await show('focus', !quiet) && !over) { await wait(1200); await show('day', !quiet); }
      shown = Date.now(); await wait(quiet ? 6000 : 0);
    }
  };

  // ----- Time -----
  let minute = Math.floor(Date.now() / 60e3);
  const tick = () => {
    const d = new Date(), m = Math.floor(d / 60e3), step = Math.floor(d / 120e3) % 8;
    clock.textContent = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    date.textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    if (minute < m) { for (; minute < m; minute++) { data.minutes.shift(); data.minutes.push({ ok: 0, failed: 0 }); } skyline(); }
    pulse();
    if (mode === 'live' && !calls.size && Date.now() - lastCall > 9000) rest();
    // Shift the words by a few pixels now and then, so nothing burns into the screen.
    $tv.style.setProperty('--shift-x', `${[0, 2, 4, 4, 4, 2, 0, 0][step]}px`); $tv.style.setProperty('--shift-y', `${[0, 0, 0, 2, 4, 4, 4, 2][step]}px`);
  };

  // ----- Keeping in step with the gateway -----
  const stamp = (d) => { d.replay.forEach((c) => { c.at = Date.now() - c.ago * 1000; }); return d; };
  let source, last = Date.now();
  const state = (ok) => { lost = !ok; badge(); };
  return new Promise((leave) => {
    const stop = () => { over = true; source?.close(); timers.forEach(clearInterval); observer.disconnect(); scene.stop(); cutShort(); leave(); };
    const sync = async () => {
      try {
        const next = await load();
        if (over) return;
        if (!next) return stop();
        data = stamp(next); minute = Math.floor(Date.now() / 60e3); top.querySelector('h1').textContent = data.workspace;
        arrange(); numbers(); skyline(); list();
      } catch { state(false); }
    };
    const connect = () => {
      source?.close(); source = new EventSource('/api/tv/stream');
      const on = (name, f) => source.addEventListener(name, (e) => { last = Date.now(); state(true); f(JSON.parse(e.data)); });
      on('beat', () => {}); on('bye', sync); on('changed', sync); on('start', begin); on('end', finish);
      source.onopen = () => sync();
      source.onerror = () => { state(false); if (source.readyState === 2) last = 0; };
    };
    stamp(data); enter('map'); state(true); rest(); arrange(); numbers(); skyline(); list(); tick();
    const observer = new ResizeObserver(() => { arrange(); scene.layout(); });
    const timers = [setInterval(tick, 1000), setInterval(sync, 60_000), setInterval(() => { if (Date.now() - last > 45_000 || source.readyState === 2) { last = Date.now(); state(false); sync(); if (!over) connect(); } }, 8000)];
    observer.observe($tv); connect(); if (!calm) direct();
    document.fonts?.ready.then(() => scene.layout());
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
