// The world behind the live display: plugs, cables and lights in one space, seen through a moving camera.
import { calm } from './visual.js';

export const HUES = ['#ff7d66', '#ffc93c', '#35d0ba', '#69b8ff', '#ff9ac8', '#b4e04a'];
export const SUN = '#ffc93c', GOOD = '#35d0ba', BAD = '#ff7d66';
const TAU = Math.PI * 2, mix = (a, b, k) => a + (b - a) * k, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Soft round glows are painted once per colour and then stamped, which is far cheaper than blurring. */
const glows = new Map();
function glow(color) {
  if (!glows.has(color)) {
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 128;
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, color); r.addColorStop(.25, `${color}99`); r.addColorStop(.6, `${color}26`); r.addColorStop(1, `${color}00`);
    g.fillStyle = r; g.fillRect(0, 0, 128, 128); glows.set(color, c);
  }
  return glows.get(color);
}

/** `bounds()` returns the free area { top, bottom } between the overlays, and where the side words start. */
export function createScene({ root, back, canvas, hub, bounds }) {
  const ctx = canvas.getContext('2d'), sky = back.getContext('2d'); back.width = 96; back.height = 54;
  let nodes = [], W = 0, H = 0, u = 16, wide = true, dpr = 1, hubR = 80, hx = 0, hy = 0;
  let level = 2, frames = 0, spent = 0, raf = 0, last = 0, clock = Math.random() * 100;
  let energy = 0, target = 0, kick = 0, scene = 'map', focus = null, dial = null, day = 0, close = 0, hubShown = '';
  const cam = { x: 0, y: 0, z: 1 }, lights = new Set(), waves = new Set();
  const dust = Array.from({ length: 70 }, (_, i) => ({ x: Math.random(), y: Math.random(), d: .25 + Math.random(), c: i % 7 ? '#cfeeea' : HUES[i % 6] }));

  const layout = () => {
    W = root.clientWidth; H = root.clientHeight; if (!W) return;
    u = parseFloat(getComputedStyle(document.documentElement).fontSize); wide = W > H * 1.15;
    dpr = Math.min(devicePixelRatio || 1, 2, 2200 / W) * [.5, .72, 1][level];
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    hubR = hub.offsetWidth / 2; const { top, bottom } = bounds(), mid = (top + bottom) / 2;
    hx = W / 2; hy = mid;
    for (const side of ['s', 'a']) {
      const list = nodes.filter((n) => n.side === side), way = side === 's' ? -1 : 1;
      for (const n of list) n.r = n.el.firstChild.offsetHeight / 2;
      const edge = Math.max(0, ...list.map((n) => n.r + n.el.lastChild.offsetHeight)) + 2.9 * u;
      list.forEach((n, i) => {
        const t = list.length < 2 ? 0 : i / (list.length - 1) * 2 - 1, bow = .8 * u * (1 - t * t);
        if (wide) { const span = Math.min((bottom - top) / 2 - 3.2 * u, (list.length - 1) * 3.9 * u); n.x = hx + way * W * (.3 - .045 * t * t); n.y = mid + t * span; }
        else { const span = Math.min(W * (.5 - .5 / Math.max(2, list.length)), (list.length - 1) * 6 * u); n.x = hx + t * span; n.y = side === 's' ? top + edge - bow : bottom - edge + bow; }
        n.at = t;
      });
    }
    if (!last) Object.assign(cam, aim());
    if (calm) paint(0, 0);
  };

  /** Where the camera wants to be for each scene. */
  const aim = () => {
    if (scene === 'focus' && focus) { const z = wide ? 2.3 : 1.7, sx = wide ? .25 : .5, sy = wide ? .47 : .25; return { x: focus.x + (.5 - sx) * W / z, y: focus.y + (.5 - sy) * H / z, z }; }
    if (scene === 'day') { // The clock face takes the room between the header and the words.
      const { top, side } = bounds(), end = wide ? H : side, at = (top + end) / 2, room = Math.min((end - top) / 2, wide ? W * .21 : W / 2) - 2.9 * u, z = Math.min(1.3, Math.max(room, 3 * u) / (hubR * 1.4 * 1.75));
      return { x: hx, y: hy + (H / 2 - at) / z, z };
    }
    return { x: W / 2 + Math.sin(clock * .11) * W * .008, y: H / 2 + Math.cos(clock * .09) * H * .008, z: 1 + Math.sin(clock * .07) * .012 };
  };
  const sx = (x) => W / 2 + (x - cam.x) * cam.z, sy = (y) => H / 2 + (y - cam.y) * cam.z;

  /** Control points of a cable. It hangs, sways, and shivers after a call. */
  const curve = (n) => {
    const way = n.side === 's' ? 1 : -1, r = n.r + (n.side === 's' ? .7 : .05) * u, e = hubR * .96;
    const a = wide ? [n.wx + way * r, n.wy] : [n.wx, n.wy + way * r], b = wide ? [hx - way * e, hy + n.at * hubR * .6] : [hx + n.at * hubR * .6, hy - way * e];
    const sway = calm ? 0 : Math.sin(clock * .55 + n.phase) * (1 + energy) * .9 * u + Math.sin(clock * 24) * n.pluck * .9 * u, sag = 1.1 * u;
    const p = wide ? [a, [mix(a[0], b[0], .5), a[1] + sag + sway], [mix(a[0], b[0], .5), b[1] + sag - sway * .6], b] : [a, [a[0] + sway, mix(a[1], b[1], .5)], [b[0] - sway * .6, mix(a[1], b[1], .5)], b];
    return p.map(([x, y]) => [sx(x), sy(y)]);
  };
  const point = (p, t) => { const v = 1 - t, a = v * v * v, b = 3 * v * v * t, c = 3 * v * t * t, d = t * t * t; return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]]; };
  const stamp = (color, x, y, r, alpha) => { if (alpha <= .004) return; ctx.globalAlpha = Math.min(1, alpha); ctx.drawImage(glow(color), x - r, y - r, r * 2, r * 2); };

  /** Up close, cables melt away before they reach the words. */
  const fade = (p, color) => { const g = wide ? ctx.createLinearGradient(p[0][0], 0, p[0][0] + W * .13, 0) : ctx.createLinearGradient(0, p[0][1], 0, p[0][1] + H * .1), end = Math.round((1 - close) * 255).toString(16).padStart(2, '0'); g.addColorStop(0, color); g.addColorStop(1, color + end); return g; };

  const paintSky = () => {
    sky.globalAlpha = 1; sky.globalCompositeOperation = 'source-over'; sky.fillStyle = '#0a2730'; sky.fillRect(0, 0, 96, 54); sky.globalCompositeOperation = 'lighter';
    const blob = (c, x, y, r, a) => { sky.globalAlpha = a; sky.drawImage(glow(c), x - r, y - r, r * 2, r * 2); };
    const hot = energy + kick * .4, wx = sx(hx) / W * 96, wy = sy(hy) / H * 54;
    blob('#1c7f86', 22 + Math.sin(clock * .13) * 16, 16 + Math.cos(clock * .1) * 12, 48, .42 + hot * .2);
    blob('#2a5fa0', 78 + Math.cos(clock * .09) * 14, 40 + Math.sin(clock * .12) * 12, 46, .32 + hot * .2);
    blob(focus && scene === 'focus' ? focus.color : '#b3563f', 62 + Math.sin(clock * .08 + 2) * 26, 8 + Math.sin(clock * .11) * 8, 36, .16 + hot * .22);
    blob(SUN, wx, wy, 26 * cam.z, .14 + hot * .3);
  };

  const paintDial = () => {
    const x0 = sx(hx), y0 = sy(hy), R = hubR * cam.z * 1.4, L = R * .75, max = Math.max(1, ...dial.hours.map((h) => h.ok + h.failed));
    ctx.lineCap = 'round'; ctx.lineWidth = TAU * R / 24 * .56;
    dial.hours.forEach((h, i) => {
      const k = calm ? 1 : clamp(day * 2.1 - i * .046, 0, 1), e = 1 - (1 - k) ** 3, a = ((dial.now - 23 + i + 24) % 24) / 24 * TAU - Math.PI / 2, c = Math.cos(a), s = Math.sin(a), n = h.ok + h.failed;
      const line = (from, to, color, alpha) => { ctx.globalAlpha = alpha * day; ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(x0 + c * from, y0 + s * from); ctx.lineTo(x0 + c * to, y0 + s * to); ctx.stroke(); };
      const good = L * h.ok / max * e, bad = L * h.failed / max * e, gap = h.ok && h.failed ? ctx.lineWidth * 1.15 : 0;
      if (!n) line(R, R + .1, '#2b5a67', 1);
      if (h.ok) line(R, R + good, i === 23 ? '#5fe0cb' : '#1fb39d', e);
      if (h.failed) line(R + good + gap, R + good + gap + bad, '#f0594f', e);
    });
    ctx.globalAlpha = day; ctx.fillStyle = '#d5e8e8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `700 ${1.15 * u}px Gabarito, sans-serif`;
    ['12 am', '6 am', '12 pm', '6 pm'].forEach((l, i) => { const a = i / 4 * TAU - Math.PI / 2, r = R + L + (i % 2 ? 1.7 : 1.4) * u; ctx.fillText(l, x0 + Math.cos(a) * r, y0 + Math.sin(a) * r); });
  };

  const paint = (dt, now) => {
    clock += dt; const ease = (v) => (calm ? 1 : 1 - Math.exp(-dt * v));
    energy = mix(energy, target, ease(1.2)); kick = Math.max(0, kick - dt * 1.4);
    day = mix(day, scene === 'day' ? 1 : 0, ease(2.2)); close = mix(close, scene === 'focus' ? 1 : 0, ease(2.4));
    const goal = aim(); for (const k of ['x', 'y', 'z']) cam[k] = mix(cam[k], goal[k], ease(1.9));
    if (level && !(frames % 3)) paintSky();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, W, H);

    if (level) for (const p of level > 1 ? dust : dust.slice(0, 30)) {
      p.y -= dt * (.006 + energy * .03) * p.d; if (p.y < -.05) { p.y = 1.05; p.x = Math.random(); }
      const x = ((p.x - (cam.x / W - .5) * p.d * .5) % 1 + 1) % 1; stamp(p.c, x * W, p.y * H, p.d * .42 * u * cam.z, .2 + .35 * p.d * (.6 + .4 * Math.sin(clock * .8 + p.x * 40)));
    }
    for (const w of waves) {
      const k = (now - w.t0) / 1700; if (k >= 1) { waves.delete(w); continue; }
      const r = (hubR + (1 - (1 - k) ** 3) * Math.max(W, H) * .5) * cam.z, x = sx(hx), y = sy(hy), c = r * .52;
      ctx.globalAlpha = (1 - k) ** 2 * .55 * w.power; ctx.strokeStyle = w.color; ctx.lineWidth = (1 + (1 - k) * .5 * u) * w.power;
      ctx.beginPath(); ctx.moveTo(x - r + c, y - r); for (const [ax, ay, bx, by] of [[1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1], [-1, -1, 1, -1]]) ctx.arcTo(x + ax * r, y + ay * r, x + bx * r, y + by * r, c); ctx.closePath(); ctx.stroke();
    }

    for (const n of nodes) {
      n.pluck = Math.max(0, n.pluck - dt * 1.1); n.flash = Math.max(0, n.flash - dt * 1.1); n.born = Math.min(1, n.born + (calm ? 1 : dt * 1.1));
      n.wx = n.x + (calm ? 0 : Math.sin(clock * .37 + n.phase) * .3 * u); n.wy = n.y + (calm ? 0 : Math.cos(clock * .31 + n.phase * 1.7) * .38 * u);
      n.alpha = (1 - day) * (n === focus ? 1 : 1 - close * (n.side === 'a' ? 1 : .8)); n.p = curve(n);
    }
    const width = .62 * u * cam.z ** .75; ctx.lineCap = 'round';
    for (const n of nodes) {
      if (n.alpha < .02) continue;
      const p = n.p, draw = (dy) => { ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1] + dy); ctx.bezierCurveTo(p[1][0], p[1][1] + dy, p[2][0], p[2][1] + dy, p[3][0], p[3][1] + dy); ctx.stroke(); };
      if (n.off) { ctx.globalAlpha = n.alpha * .7; ctx.strokeStyle = '#7fa3a9'; ctx.lineWidth = width * .42; ctx.setLineDash([.1, width * 1.3]); draw(0); ctx.setLineDash([]); continue; }
      ctx.globalAlpha = n.alpha * .4 * (1 - close); ctx.strokeStyle = '#03161c'; ctx.lineWidth = width * 1.5; draw(width * .75);
      if (n.pluck > .02 && level) { ctx.globalAlpha = n.alpha * n.pluck * .35; ctx.strokeStyle = n.flashColor; ctx.lineWidth = width * 3.4; draw(0); }
      ctx.globalAlpha = n.alpha; ctx.strokeStyle = close > .01 ? fade(p, n.color) : n.color; ctx.lineWidth = width; if (n.born < 1) { const len = W; ctx.setLineDash([len * n.born ** 2, len * 3]); } draw(0);
      ctx.globalAlpha = n.alpha * .45 * (1 - close); ctx.strokeStyle = '#fff'; ctx.lineWidth = width * .2; draw(-width * .2); ctx.setLineDash([]);
    }
    if (dial && day > .02) paintDial();

    ctx.globalCompositeOperation = 'lighter';
    stamp(SUN, sx(hx), sy(hy), hubR * cam.z * (2 + kick * .5), (.22 + energy * .3 + kick * .35) * (1 - day * .5) * (1 - close));
    for (const n of nodes) if (n.flash > 0) stamp(n.flashColor, sx(n.wx), sy(n.wy), 6.5 * u * cam.z, n.flash * n.alpha);
    for (const l of lights) {
      const k = clamp((now - l.t0) / l.dur, 0, 1), e = k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2, n = l.node, size = l.ghost ? .72 : 1;
      if (n.p) for (let i = level > 1 ? 15 : 8; i >= 0; i--) {
        const at = clamp(e - i * (level > 1 ? .014 : .026), 0, 1), [x, y] = point(n.p, l.toHub ? at : 1 - at), f = 1 - i / 16;
        stamp(l.color, x, y, (i ? 1.15 * f + .25 : 2.6) * u * size * cam.z ** .8, (i ? f * .5 : .9) * n.alpha);
        if (!i) stamp('#ffffff', x, y, .95 * u * size * cam.z ** .8, n.alpha);
      }
      if (k >= 1) { lights.delete(l); l.done(); }
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;

    for (const n of nodes) {
      n.el.style.transform = `translate3d(${sx(n.wx).toFixed(2)}px,${sy(n.wy).toFixed(2)}px,0) scale(${cam.z.toFixed(4)})`;
      const o = n.alpha.toFixed(2); if (o !== n.shown) { n.shown = o; n.el.style.opacity = o; }
    }
    const o = (1 - close).toFixed(2); if (o !== hubShown) { hubShown = o; hub.style.opacity = o; }
    hub.style.transform = `translate3d(${sx(hx).toFixed(2)}px,${sy(hy).toFixed(2)}px,0) translate(-50%,-50%) scale(${(cam.z * (1 + kick * .05)).toFixed(4)})`;
  };

  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = last ? (now - last) / 1000 : .016; last = now; frames++;
    // Slow devices get a simpler picture instead of a stuttering one.
    if (dt < .25) spent += dt;
    if (frames % 90 === 0) { if (spent / 90 > .03 && level > 0) { level--; root.dataset.quality = level; if (!level) paintSky(); layout(); } spent = 0; }
    paint(Math.min(dt, .1), now);
  };
  root.dataset.quality = level;
  if (!calm) raf = requestAnimationFrame(loop);
  const busy = () => calm || document.hidden || lights.size > 48;

  return {
    layout,
    get wide() { return innerWidth > innerHeight * 1.15; },
    set(list) { nodes = list.map((n, i) => Object.assign(n, { phase: n.phase ?? i * 1.9 + (n.side === 's' ? 0 : 4), pluck: n.pluck ?? 0, flash: n.flash ?? 0, flashColor: n.flashColor ?? SUN, born: n.born ?? 0 })); layout(); },
    fly: (node, toHub, color, ghost) => (busy() || !node ? Promise.resolve() : new Promise((done) => { node.pluck = Math.min(1, node.pluck + (ghost ? .25 : .7)); node.flashColor = color; lights.add({ node, toHub, color, ghost, dur: ghost ? 1000 : 900, t0: performance.now(), done }); })),
    flash(node, color, power = 1) { if (node && !calm) { node.flash = power; node.flashColor = color; } },
    wave(color, power = 1) { kick = Math.max(kick, power); if (!busy() && level) waves.add({ color, power, t0: performance.now() }); },
    set energy(v) { target = v; },
    set dial(v) { dial = v; },
    go(name, node = null) { scene = name; if (node) focus = node; if (calm) paint(0, 0); },
    stop() { cancelAnimationFrame(raf); },
  };
}
