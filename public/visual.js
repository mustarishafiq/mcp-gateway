// Visuals and motion: icons, plugs, the cable stage, charts.
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** h('div.class', { props }, ...children). Text is always inserted as text, never as HTML. */
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'vars') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x); // CSP blocks the style attribute
    else if (['value', 'checked', 'disabled', 'required'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== false) el.setAttribute(k, v);
  el.append(...kids.flat(9).filter(Boolean));
  return el;
}

const ICONS = {
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.300 1.300M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.300-1.300',
  chart: 'M5 20v-7M12 20V4M19 20v-11', users: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20a6.500 6.500 0 0 1 13 0M16 4.500a3.500 3.500 0 0 1 0 6M18 14.500a6.500 6.500 0 0 1 3.500 5.500',
  plus: 'M12 5v14M5 12h14', copy: 'M9 9h11v11H9zM15 9V4H4v11h5', check: 'M5 12.500l4.500 4.500L19 7', x: 'M6 6l12 12M18 6L6 18', play: 'M8 5l11 7-11 7z', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', file: 'M6 3h8l4 4v14H6zM14 3v4h4', terminal: 'M4 5h16v14H4zM8 10l2.500 2L8 14M13 15h3', pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  chat: 'M4 5h16v11H11l-4 4v-4H4z', spark: 'M12 3l2.200 6.800L21 12l-6.800 2.200L12 21l-2.200-6.800L3 12l6.800-2.200z', flow: 'M5 8a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM19 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM5 21a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM7.500 5.500c6 0 3 6.500 9 6.500M7.500 18.500c6 0 3-6.500 9-6.500', gauge: 'M4 17a8 8 0 1 1 16 0M12 17l4-5', cursor: 'M5 4l14 6-6 2.500L10 19z', arrow: 'M19 12H5M11 6l-6 6 6 6', out: 'M14 4h5v16h-5M4 12h10M10 8l4 4-4 4', cut: 'M4 12h5M15 12h5M10 7l4 10', eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
};
export const icon = (name) => s('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, s('path', { d: ICONS[name] }));

const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
/** A coloured plug: the visual identity of each system. */
export const plug = (sys, cls = '', props = {}) => h(`span.plug.hue-${sys.hue ?? 0}${cls}`, { 'aria-hidden': 'true', ...props }, initials(sys.name));
export const face = (name, i = 0) => h(`span.face.hue-${i % 6}`, { 'aria-hidden': 'true' }, initials(name));
export const clientIcon = (name) => (/code|curl|\bcli\b/i.test(name) ? 'terminal' : /cursor/i.test(name) ? 'cursor' : /gpt|openai/i.test(name) ? 'spark' : /n8n|zapier|make\b|flow|automat/i.test(name) ? 'flow' : /^dashboard/i.test(name) ? 'gauge' : 'chat');
export const chip = (name) => h('span.chip', { 'aria-hidden': 'true' }, icon(clientIcon(name)));
export const hubMini = () => h('span.hub-mini', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
export const wire = (cls = '.live') => h(`i.wire${cls}`, { 'aria-hidden': 'true' });

export function countUp(el, to) {
  const f = new Intl.NumberFormat('en-MY');
  el.textContent = f.format(to);
  if (calm || to < 2) return el;
  const t0 = performance.now(), dur = 900;
  const step = (t) => { const k = Math.min(1, Math.max(0, (t - t0) / dur)); el.textContent = f.format(Math.round(to * (1 - (1 - k) ** 4))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
  return el;
}

/** A small burst when something connects. */
export function burst(target) {
  if (calm || !target) return;
  const r = target.getBoundingClientRect(), layer = h('div.burst', { 'aria-hidden': 'true' });
  layer.style.left = `${r.left + r.width / 2}px`; layer.style.top = `${r.top + r.height / 2}px`;
  document.body.append(layer);
  const runs = Array.from({ length: 26 }, (_, i) => {
    const bit = h(`i.hue-${i % 6}`), a = (i / 26) * Math.PI * 2, d = 70 + Math.random() * 110;
    layer.append(bit);
    return bit.animate([{ transform: 'translate(-50%,-50%) scale(.3)' }, { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d - 30}px) rotate(${Math.random() * 500}deg) scale(1)`, opacity: 1, offset: .55 },
      { transform: `translate(${Math.cos(a) * d * 1.1}px, ${Math.sin(a) * d + 70}px) rotate(${Math.random() * 900}deg) scale(.4)`, opacity: 0 }], { duration: 1100 + Math.random() * 400, easing: 'cubic-bezier(.15,.8,.4,1)', fill: 'forwards' }).finished;
  });
  Promise.allSettled(runs).then(() => layer.remove());
}

/**
 * The stage: systems on one side, the hub in the middle, AI apps on the other, joined by cables.
 * Positions come from the CSS grid; cables are redrawn on resize, so the vertical mobile layout works too.
 */
export function stage({ systems, clients, calls, demo }) {
  const svg = s('svg', { class: 'cables', 'aria-hidden': 'true' });
  const node = (tag, props, ...kids) => h(demo ? tag.replace(/^a/, 'div') : tag, demo ? { vars: props.vars } : props, ...kids);
  const left = systems.map((x, i) => ({ el: node(`a.node${x.enabled === false ? '.off' : ''}`, { href: x.href, vars: { '--i': i } }, plug(x, x.enabled === false ? '.out' : ''), h('span.label', x.name)), x }));
  const right = clients.map((x, i) => ({ el: node(`a.node.client${x.ghost ? '.ghost' : ''}`, { href: x.href, vars: { '--i': i + systems.length } }, chip(x.name), h('span.label', x.name)), x }));
  const number = h('b');
  const hub = h('div.hub', h('div.lights', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), calls === undefined ? h('strong', 'MCP Gateway') : [number, h('span', 'calls in 24 hours')]);
  if (calls !== undefined) countUp(number, calls);
  const root = h('div.stage', demo ? { 'aria-hidden': 'true' } : {}, svg, h('div.side', left.map((n) => n.el)), h('div.core', hub), h('div.side.right', right.map((n) => n.el)));

  let first = true;
  const draw = () => {
    const box = root.getBoundingClientRect();
    if (!box.width) return;
    svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    // offset* ignores transforms, so entrance animations do not disturb the measurements.
    const rel = (e) => { let l = 0, t = 0; for (let n = e; n && n !== root; n = n.offsetParent) { l += n.offsetLeft; t += n.offsetTop; } const w = e.offsetWidth, k = e.offsetHeight; return { l, r: l + w, t, b: t + k, cx: l + w / 2, cy: t + k / 2 }; };
    const H = rel(hub), vertical = getComputedStyle(root).getPropertyValue('--flow').trim() === 'down';
    const paths = [];
    const cable = (from, to, n, i, kind) => {
      const d = vertical ? `M${from.x} ${from.y} C${from.x} ${(from.y + to.y) / 2} ${to.x} ${(from.y + to.y) / 2} ${to.x} ${to.y}` : `M${from.x} ${from.y} C${(from.x + to.x) / 2} ${from.y} ${(from.x + to.x) / 2} ${to.y} ${to.x} ${to.y}`;
      const off = n.x.enabled === false || n.x.ghost, hue = kind === 'in' ? ` hue-${n.x.hue ?? 0}` : ' plain';
      paths.push(s('g', { class: `cable${hue}${off ? ' off' : ''}${first ? ' enter' : ''}` }, s('path', { d, class: 'shade', pathLength: 1 }), s('path', { d, class: 'core-line', pathLength: 1 }),
        !off && !calm && Array.from({ length: n.x.calls > 20 ? 3 : n.x.calls ? 2 : 1 }, (_, k, count = n.x.calls > 20 ? 3 : n.x.calls ? 2 : 1) => {
          const dur = 2.6 + (i % 3) * .5;
          return s('circle', { r: 5, class: 'packet' }, s('animateMotion', { dur: `${dur}s`, begin: `${-(k * dur) / count - i * .7}s`, repeatCount: 'indefinite', path: d, calcMode: 'spline', keyTimes: '0;1', keySplines: '.45 0 .55 1', ...(k % 2 ? { keyPoints: '1;0' } : { keyPoints: '0;1' }) }));
        })));
    };
    const spread = (i, n, size) => (n < 2 ? 0 : (i / (n - 1) - .5) * size);
    left.forEach((n, i) => { const p = rel(n.el.firstChild); cable(vertical ? { x: p.cx, y: p.b } : { x: p.r, y: p.cy }, vertical ? { x: H.cx + spread(i, left.length, (H.r - H.l) * .65), y: H.t + 4 } : { x: H.l + 4, y: H.cy + spread(i, left.length, (H.b - H.t) * .6) }, n, i, 'in'); });
    right.forEach((n, i) => { const p = rel(n.el.firstChild); cable(vertical ? { x: H.cx + spread(i, right.length, (H.r - H.l) * .65), y: H.b - 4 } : { x: H.r - 4, y: H.cy + spread(i, right.length, (H.b - H.t) * .6) }, vertical ? { x: p.cx, y: p.t } : { x: p.l, y: p.cy }, n, i + left.length, 'out'); });
    svg.replaceChildren(...paths);
  };
  let w = 0, hgt = 0;
  new ResizeObserver(([e]) => { const { width, height } = e.contentRect; if (width === w && height === hgt) return; w = width; hgt = height; draw(); first = false; }).observe(root);
  document.fonts?.ready.then(() => draw());
  return root;
}

/** Small 24-hour bars on a system card. */
export function spark(hours) {
  const max = Math.max(1, ...hours);
  return h('div.spark', { role: 'img', 'aria-label': `${hours.reduce((a, b) => a + b, 0)} calls in 24 hours` }, hours.map((n, i) => h(`i${n ? '' : '.zero'}`, { vars: { '--v': n / max, '--i': i }, title: `${n} calls, ${23 - i} hours ago` })));
}
export function meter(read, write, off) {
  const total = read + write + off;
  return h('div.meter', { 'aria-hidden': 'true' }, [['read', read], ['write', write], ['rest', off]].filter(([, n]) => n).map(([k, n]) => h(`i.${k}`, { vars: { '--n': n / total * 100 } })), !total && h('i.rest', { vars: { '--n': 100 } }));
}
export function ring(ok, total) {
  const v = total ? ok / total : 0;
  const n = h('b'); countUp(n, Math.floor(v * 100));
  return h('div.ring', s('svg', { viewBox: '0 0 120 120', 'aria-hidden': 'true' }, s('circle', { cx: 60, cy: 60, r: 50, class: 'track' }), total > 0 && s('circle', { cx: 60, cy: 60, r: 50, class: 'arc', pathLength: 100, 'stroke-dasharray': `${v * 100} 100`, transform: 'rotate(-90 60 60)' })), h('div', total ? [n, h('span', '%')] : h('b', '–')));
}
export function hourChart(hours) {
  const max = Math.max(1, ...hours.map((x) => x.ok + x.failed)), now = new Date();
  const label = (i) => new Date(now - (23 - i) * 3600e3).toLocaleTimeString('en-MY', { hour: 'numeric' });
  const tip = h('div.tip', { hidden: true });
  const plot = h('div.plot', hours.map((x, i) => {
    const text = `${label(i)}: ${x.ok} succeeded, ${x.failed} failed`;
    const show = () => { tip.hidden = false; tip.textContent = text; tip.style.setProperty('--at', `${(i + .5) / 24 * 100}%`); };
    return h('button.bar', { type: 'button', 'aria-label': text, tabindex: x.ok + x.failed ? 0 : -1, onpointerenter: show, onfocus: show, onpointerleave: () => { tip.hidden = true; }, onblur: () => { tip.hidden = true; } },
      x.failed > 0 && h('i.failed', { vars: { '--v': x.failed / max, '--i': i } }), x.ok > 0 && h('i.good', { vars: { '--v': x.ok / max, '--i': i } }), !(x.ok + x.failed) && h('i.none'));
  }));
  return h('div.chart', h('div.key', h('span', h('i.good'), 'Success'), h('span', h('i.failed'), 'Failed'), h('small', `Peak: ${max === 1 && !hours.some((x) => x.ok + x.failed) ? 0 : max} per hour`)), h('div.frame', plot, tip), h('div.axis', { 'aria-hidden': 'true' }, [0, 8, 16, 23].map((i) => h('span', i === 23 ? 'Now' : label(i)))));
}
