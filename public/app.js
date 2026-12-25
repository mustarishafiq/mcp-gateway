import { burst, calm, chip, countUp, face, h, hourChart, hubMini, icon, meter, plug, ring, spark, stage, wire } from './visual.js';

// ---------- Basics ----------
const $app = document.getElementById('app');
let me = null;

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers: { 'x-csrf-token': me?.csrf ?? '', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Cannot reach the gateway. Check your internet connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && me) { me = null; start(); }
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  if (t.matches(':popover-open')) t.hidePopover();
  t.replaceChildren(icon('check'), msg); t.showPopover();
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidePopover(), 3000);
}
const fmt = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (s) => (s ? fmt.format(new Date(s)) : 'Never');
const kind = (access) => h(`span.kind.${access}`, access === 'read' ? 'Read' : 'Write');
const isAdmin = () => me.role === 'admin';

const field = (label, control, hint) => h('label.field', h('span', label), control, hint && h('small', hint));
const input = (name, props = {}) => h('input', { name, autocomplete: 'off', ...props });
const select = (name, options, value, props = {}) => {
  const s = h('select', { name, ...props }, options.map(([v, l]) => h('option', { value: v }, l)));
  s.value = value ?? options[0]?.[0] ?? '';
  return s;
};
const check = (name, label, checked, props = {}) => h('label.check', h('input', { type: 'checkbox', name, checked: !!checked, ...props }), label);

/** A form that shows errors in place and blocks double submits. */
function form(submit, ...kids) {
  const err = h('div.error', { role: 'alert' });
  const f = h('form.form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const btns = [...document.querySelectorAll('button')].filter((b) => b.form === f && b.type === 'submit');
    btns.forEach((b) => { b.disabled = true; });
    try { await submit(f.elements, f); } catch (x) { err.textContent = x.message; err.scrollIntoView({ block: 'nearest' }); }
    btns.forEach((b) => { b.disabled = false; });
  } }, ...kids, err);
  f.id = `f${Math.random().toString(36).slice(2)}`;
  return f;
}


function copyBox(text, wrap) {
  const b = h('button.copy-btn', { type: 'button', 'aria-label': `Copy ${text.slice(0, 60)}`, onclick: async () => {
    try { await navigator.clipboard.writeText(text); b.replaceChildren(icon('check')); b.classList.add('done'); toast('Copied'); setTimeout(() => { b.replaceChildren(icon('copy')); b.classList.remove('done'); }, 1600); } catch { toast('Could not copy. Select the text and copy it yourself.'); }
  } }, icon('copy'));
  return h(`div.copy${wrap ? '.wrap' : ''}`, h('code', { title: text }, text), b);
}

/** A box on desktop; a side panel (tablet) or bottom panel (mobile) through CSS. */
function modal(title, content, footer, art) {
  const d = h('dialog.modal', { 'aria-label': title, onclose: () => d.remove(), oncancel: (e) => { e.preventDefault(); d.close(); }, onclick: (e) => { if (e.target === d) d.close(); } },
    h('div.shell', h('span.grab', { 'aria-hidden': 'true' }), h('header', art, h('h2', title), h('button.round', { type: 'button', 'aria-label': 'Close', onclick: () => d.close() }, icon('x'))),
      h('div.content', content), footer && h('footer', footer)));
  const close = d.close.bind(d);
  let closing = false;
  d.close = async () => {
    if (closing) return; closing = true;
    if (!calm) { d.classList.add('leaving'); await Promise.allSettled(d.getAnimations({ subtree: true }).filter((a) => /^(sheet|box|fade)-/.test(a.animationName ?? '')).map((a) => a.finished)); }
    close();
  };
  document.body.append(d); d.showModal();
  return d;
}
function confirmDelete(title, text, label, action) {
  const f = form(async () => { await action(); d.close(); }, h('p', text));
  const d = modal(title, f, [h('button.btn.danger.primary', { type: 'submit', form: f.id }, label), h('button.btn', { type: 'button', onclick: () => d.close() }, 'Cancel')]);
}


const toolText = (x) => (x.total ? [x.read_on && `${x.read_on} read`, x.write_on && `${x.write_on} write`, !x.read_on && !x.write_on && 'All tools are off'].filter(Boolean).join(', ') : 'No tools yet');
const morph = (id) => ({ vars: { 'view-transition-name': `sys-${id}` } });

// ---------- Frame & routes ----------

function shell(...content) {
  const items = [['#/', 'Systems', 'plug'], ['#/connections', 'Connections', 'link'], ['#/log', 'Log', 'chart'], ...(isAdmin() ? [['#/users', 'Users', 'users']] : [])];
  const now = location.hash || '#/';
  const active = (p) => (p === '#/' ? now === '#/' || /^#\/(s\/|new)/.test(now) : now.startsWith(p) || (p === '#/log' && now === '#/tv'));
  $app.replaceChildren(
    h('header.top', h('a.brand', { href: '#/' }, hubMini(), h('span', 'MCP Gateway')),
      h('nav.dock', { 'aria-label': 'Main' }, items.map(([p, l, i]) => h('a', { href: p, 'aria-current': active(p) && 'page' }, active(p) && h('i.blob'), icon(i), h('span', l)))),
      h('a.account', { href: '#/account', 'aria-label': `The account ${me.name}` }, h('span', me.name), face(me.name, 3))),
    h('main.page', ...content.filter(Boolean)));
}
const head = (title, sub, actions, back, art) => h('div.head', back && h('a.back', { href: back[0] }, icon('arrow'), back[1]), h('div.title', art, h('div', h('h1', title), sub && h('p', sub))), actions);

let nav = 0;
async function route(e) {
  if (!me) return;
  const turn = ++nav, [, a, b, c] = (location.hash || '#/').split('/');
  document.querySelectorAll('dialog').forEach((d) => d.close());
  const pages = { '': systemsPage, new: newSystemPage, s: () => systemPage(b, c), log: logPage, connections: connectionsPage, users: usersPage, account: accountPage, ...(isAdmin() ? { tv: screensPage } : {}) };
  let view;
  try { view = [await (pages[a ?? ''] ?? systemsPage)()].flat(); } catch (x) {
    view = [h('div.empty', h('div.rail', plug({ name: '?', hue: 0 }), wire('.cut'), hubMini()), h('h1', 'This page could not be opened'), h('p', x.message), h('button.btn', { onclick: route }, 'Try again'))];
  }
  if (turn !== nav || !me) return;
  const paint = () => { shell(...view); if (e?.type === 'hashchange') scrollTo(0, 0); };
  // Transitions run between pages only; refreshing data does not replay large animations.
  $app.classList.toggle('still', e === 'refresh');
  if (e?.type === 'hashchange' && document.startViewTransition && !calm) { const t = document.startViewTransition(paint); t.finished.catch(() => {}); t.ready.catch(() => {}); await t.updateCallbackDone.catch(() => {}); } else paint();
}
const refresh = async () => { const y = scrollY; await route('refresh'); scrollTo(0, y); };
addEventListener('hashchange', route);

const demoStage = () => stage({ demo: true, systems: ['Stock', 'CRM', 'Billing'].map((name, hue) => ({ name, hue: [0, 2, 1][hue], calls: 9 })), clients: ['Claude', 'ChatGPT', 'Cursor'].map((name) => ({ name })) });
const gate = (...kids) => $app.replaceChildren(h('main.gate', h('div.gate-art', demoStage(), h('p', 'Your systems on one end. AI on the other.')), h('div.gate-box', ...kids.flat())));

async function start() {
  const r = await api('GET', '/me').catch((e) => ({ error: e.message }));
  if (r.error) return void gate(h('h1', 'The gateway is not responding'), h('p', r.error), h('button.btn.primary', { onclick: start }, 'Try again'));
  const next = new URLSearchParams(location.search).get('next');
  if (r.user) {
    me = r.user;
    if (next?.startsWith('/authorize?')) return void location.replace(next);
    return route();
  }
  me = null;
  const after = async (path, el, names) => { await api('POST', path, Object.fromEntries(names.map((n) => [n, el[n].value]))); await start(); };
  gate(r.setup
    ? [h('h1', 'Set up your gateway'), h('p', 'Create the first admin account. The setup code is in the server log.'),
      form((el) => after('/setup', el, ['code', 'workspace', 'name', 'email', 'password']),
        h('div.pair', field('Setup code', input('code')), field('Company name', input('workspace', { autocomplete: 'organization' }))), field('Your name', input('name', { autocomplete: 'name' })),
        field('Email', input('email', { type: 'email', autocomplete: 'username' })), field('Password', input('password', { type: 'password', autocomplete: 'new-password' }), 'At least 10 characters.'),
        h('button.btn.primary', 'Create admin account'))]
    : [h('h1', 'Welcome back'), h('p', next ? 'Log in first to connect your app.' : 'Log in to manage systems and connections.'),
      form((el) => after('/login', el, ['email', 'password']), field('Email', input('email', { type: 'email', autocomplete: 'username' })),
        field('Password', input('password', { type: 'password', autocomplete: 'current-password' })), h('button.btn.primary', 'Log in'))]);
}

// ---------- Systems ----------

async function systemsPage() {
  const [list, conns] = await Promise.all([api('GET', '/systems'), api('GET', '/connections')]);
  const add = isAdmin() && h('a.btn.primary', { href: '#/new' }, icon('plus'), 'Add system');
  if (!list.length) return h('section.hero', h('div.hero-text', h('h1', isAdmin() ? 'Connect your first system' : 'No systems for you yet'),
    h('p', isAdmin() ? 'Pick any system that has an API. The gateway gives you one MCP URL for Claude, ChatGPT and other apps.' : 'Ask an admin to give you access to the systems you need.'), add), demoStage());

  // The hero shows real connections; apps that are not connected yet appear faded.
  const names = [...new Set(conns.map((c) => c.name))].slice(0, 4);
  const ghosts = ['Claude', 'ChatGPT', 'Cursor'].filter((n) => !names.some((x) => x.toLowerCase().includes(n.toLowerCase()))).slice(0, Math.max(0, 3 - names.length));
  const clients = [...names.map((name) => ({ name, href: '#/connections', calls: 9 })), ...ghosts.map((name) => ({ name, ghost: true, href: `#/s/${list[0].id}/connect` }))];
  const busy = [...list].sort((a, b) => b.enabled - a.enabled || b.calls - a.calls).slice(0, 5).map((x) => ({ ...x, href: `#/s/${x.id}` }));
  const on = list.filter((x) => x.enabled).length;
  return [h('section.hero', h('div.hero-text', h('h1', on === list.length ? `${on} ${on === 1 ? 'system' : 'systems'} connected` : `${on} of ${list.length} systems connected`),
    h('p', names.length ? `${names.length} ${names.length === 1 ? 'app' : 'apps'} can use them right now.` : 'No AI app is connected yet. Open a system to get its MCP URL.'), add),
  stage({ systems: busy, clients, calls: list.reduce((a, x) => a + x.calls, 0) })),
  h('ul.cards', list.map((x, i) => h(`li.card.hue-${x.hue}${x.enabled ? '' : '.off'}`, { vars: { '--i': i } },
    h('a.socket', { href: `#/s/${x.id}`, 'aria-label': `Open ${x.name}` }, wire(x.enabled ? '.live' : ''), plug(x, x.enabled ? '' : '.out', morph(x.id)), h('span.outlet', h('i'), h('i'), h('i'))),
    h('div.card-body', h('div', h('h2', h('a', { href: `#/s/${x.id}` }, x.name)), h('span.host', x.enabled ? new URL(x.base_url).host : 'Turned off')),
      h('div', meter(x.read_on, x.write_on, isAdmin() ? x.total - x.read_on - x.write_on : 0), h('small', toolText(x))),
      h('div', spark(x.hours), h('small', x.calls ? `${x.calls} ${x.calls === 1 ? 'call' : 'calls'} in 24 hours` : 'No calls in 24 hours', x.failed ? h('span.bad', `, ${x.failed} failed`) : '')),
      copyBox(x.mcp_url)))))];
}

const SOURCES = [['url', 'OpenAPI URL', 'Swagger works too', 'globe'], ['file', 'File', 'OpenAPI or Postman', 'file'], ['curl', 'cURL', 'Paste one command', 'terminal']];
/** Import sources as tiles; the field changes with the choice. */
function sourceFields(extra = []) {
  const text = h('textarea.mono', { name: 'content', rows: 6, spellcheck: 'false', placeholder: "curl https://api.example.com/v1/orders -H 'Authorization: Bearer ...'" });
  const fileName = h('b', 'Choose a file'), file = h('input', { type: 'file', accept: '.json,.yaml,.yml', onchange: async () => { const f = file.files[0]; if (f) { fileName.textContent = f.name; panes.file.dataset.text = await f.text(); } } });
  const panes = {
    url: field('API document URL', input('url', { type: 'url', placeholder: 'https://api.example.com/openapi.json' })),
    file: h('label.drop', icon('file'), fileName, h('small', 'JSON or YAML, up to 10 MB'), file),
    curl: field('cURL command', text, 'Only read, never executed.'), manual: h('p.note', 'You will fill in the system details first, then add tools one by one.'),
  };
  const show = (k) => Object.entries(panes).forEach(([n, p]) => { p.hidden = n !== k; });
  show('url');
  return h('div.form', h('fieldset.tiles', h('legend', 'Where should the endpoints come from?'), [...SOURCES, ...extra].map(([k, l, d, i], n) => h(`label.tile.hue-${n + 1}`, h('input', { type: 'radio', name: 'kind', value: k, checked: k === 'url', onchange: () => show(k) }), h('span.tile-art', icon(i)), h('b', l), h('small', d)))), Object.values(panes));
}
const preview = (el, f) => api('POST', '/import/preview', { url: { url: el.url.value }, file: { content: f.querySelector('.drop').dataset.text ?? '' }, curl: { content: el.content.value } }[el.kind.value]);

/** Endpoint picker. GETs are preselected; too many tools confuse the AI. */
function picker(tools) {
  const reads = tools.filter((t) => t.access === 'read').length;
  const chosen = new Set(tools.length === 1 ? tools : reads <= 20 ? tools.filter((t) => t.access === 'read') : []);
  const number = h('b'), advice = h('span'), bar = h('i'), list = h('div.pick'), search = h('input', { type: 'search', placeholder: 'Search endpoints', 'aria-label': 'Search endpoints', oninput: () => draw() });
  const shown = () => tools.filter((t) => `${t.name} ${t.method} ${t.path} ${t.description}`.toLowerCase().includes(search.value.toLowerCase()));
  const tally = () => { number.textContent = chosen.size; bar.style.setProperty('--n', Math.min(100, chosen.size / 20 * 100)); bar.className = chosen.size > 20 ? 'over' : ''; advice.textContent = chosen.size > 20 ? 'More than 20 tools can confuse the AI.' : `of ${tools.length} endpoints selected`; };
  const draw = () => { list.replaceChildren(...shown().map((t) => h('label', h('input', { type: 'checkbox', checked: chosen.has(t), onchange: (e) => { e.target.checked ? chosen.add(t) : chosen.delete(t); tally(); } }), verb(t.method),
    h('span', h('b', t.name), h('small.mono', t.path), h('small.clamp', t.description.split('\n')[0]))))); tally(); };
  draw();
  return { chosen, el: h('div.stack', h('div.tally', { role: 'status' }, number, h('div', advice, h('div.gauge', bar))), h('div.tools-bar', h('div.search', icon('search'), search), h('button.btn', { type: 'button', onclick: () => { shown().forEach((t) => chosen.add(t)); draw(); } }, 'Select all'), h('button.btn', { type: 'button', onclick: () => { shown().forEach((t) => chosen.delete(t)); draw(); } }, 'Clear')),
    list, h('small', 'Read tools are turned on right away. Write tools stay off until you turn them on.')) };
}
const verb = (m) => h(`span.verb.${m.toLowerCase()}`, m === 'DELETE' ? 'DEL' : m);
const warningsBox = (w) => w.length > 0 && h('div.note', w.length === 1 ? w[0] : h('ul.steps', w.slice(0, 12).map((x) => h('li', x)), w.length > 12 && h('li', `and ${w.length - 12} more`)));

function systemFields(s = {}) {
  const c = s.auth_config ?? {}, box = h('div.form');
  const hint = s.has_secret ? 'Already saved. Leave empty to keep it.' : 'Stored encrypted and never shown again.';
  const secret = (label) => field(label, input('secret', { type: 'password', autocomplete: 'new-password' }), hint);
  const type = select('auth_type', [['none', 'None'], ['api_key', 'API key'], ['bearer', 'Bearer token'], ['basic', 'Username and password']], s.auth_type ?? 'none', { onchange: () => draw() });
  const draw = () => box.replaceChildren(...({
    none: [], bearer: [secret('Token')],
    basic: [h('div.pair', field('Username', input('username', { value: c.username ?? '' })), secret('Password'))],
    api_key: [h('div.pair', field('Sent through', select('key_in', [['header', 'Header'], ['query', 'URL query']], c.in)), field('Header or query name', input('key_name', { value: c.name ?? 'X-API-Key' }))),
      field('Prefix (optional)', input('key_prefix', { value: c.prefix ?? '' }), 'Example: Token. Headers only.'), secret('API key')],
  })[type.value]);
  draw();
  const headers = Object.entries(s.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  return h('div.form', h('div.pair', field('System name', input('name', { value: s.name ?? '' })), field('API base URL', input('base_url', { type: 'url', value: s.base_url ?? '', placeholder: 'https://api.example.com/v1' }))),
    field('Guidance for the AI (optional)', h('textarea', { name: 'description', rows: 3, placeholder: 'Example: Warehouse inventory system. Prices are in cents.' }, s.description ?? ''), 'Describe what the system does and what the AI should know.'),
    field('API authentication', type), box,
    h('details.param', { open: !!headers }, h('summary', h('b', 'Extra headers')), h('div.inner', field('One header per line', h('textarea.mono', { name: 'headers', rows: 3, placeholder: 'X-Company-Id: 12' }, headers), 'Do not put credentials here.'))));
}
const readSystem = (el) => ({
  name: el.name.value, base_url: el.base_url.value, description: el.description.value, auth_type: el.auth_type.value, secret: el.secret?.value,
  auth_config: { username: el.username?.value, in: el.key_in?.value, name: el.key_name?.value, prefix: el.key_prefix?.value },
  headers: Object.fromEntries(el.headers.value.split('\n').filter((l) => l.trim()).map((l) => { const i = l.indexOf(':'); if (i < 1) throw new Error(`Header "${l}" must look like Name: value.`); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })),
});


async function newSystemPage() {
  const wrap = h('div.wizard'), track = h('ol.track');
  const steps = ['Source', 'Endpoints', 'Details'];
  let result = null, pick = null, details = null, at = 0;
  const go = (n) => {
    const back = n < at; at = n;
    track.replaceChildren(...steps.map((l, i) => h(`li${i < n ? '.done' : i === n ? '.now' : ''}`, { 'aria-current': i === n && 'step' }, h('span', i < n ? icon('check') : String(i + 1)), l)));
    track.style.setProperty('--p', n / (steps.length - 1));
    wrap.replaceChildren(views[n]()); wrap.firstChild.classList.add(back ? 'from-left' : 'from-right');
    scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
  };
  const source = form(async (el, f) => {
    if (el.kind.value === 'manual') { result = pick = null; details = null; return go(2); }
    result = await preview(el, f); pick = picker(result.tools); details = null; go(1);
  }, sourceFields([['manual', 'Manual', 'Fill it in yourself', 'pencil']]), h('div.actions', h('button.btn.primary', 'Continue')));
  const views = [
    () => h('section.sheet', source),
    () => h('section.sheet', form(async () => { if (!pick.chosen.size) throw new Error('Select at least one endpoint.'); go(2); }, warningsBox(result.warnings), pick.el, h('div.actions', h('button.btn.primary', 'Continue'), h('button.btn', { type: 'button', onclick: () => go(0) }, 'Back')))),
    () => (details ??= h('section.sheet', form(async (el) => {
      const x = await api('POST', '/systems', { ...readSystem(el), tools: pick ? [...pick.chosen] : [] });
      await joined(el.name.value); location.hash = `#/s/${x.id}${pick ? '/connect' : ''}`;
    }, systemFields({ name: result?.name, base_url: result?.baseUrl, auth_type: result?.auth?.type, auth_config: result?.auth?.config }), h('div.actions', h('button.btn.primary', icon('plug'), 'Connect system'), h('button.btn', { type: 'button', onclick: () => go(pick ? 1 : 0) }, 'Back'))))),
  ];
  /** The moment the plug goes into the socket. */
  const joined = async (name) => {
    const p = plug({ name, hue: 1 }), o = h('span.outlet', h('i'), h('i'), h('i')), say = h('h2', 'Connecting…');
    wrap.replaceChildren(h('section.sheet.joined', { role: 'status' }, h('div.socket.big', wire('.live'), p, o), say));
    if (!calm) await new Promise((r) => setTimeout(r, 850));
    burst(o); say.textContent = `${name} is connected`;
    await new Promise((r) => setTimeout(r, calm ? 400 : 1100));
  };
  go(0);
  return [head('Add system', null, null, ['#/', 'All systems']), track, wrap];
}

async function systemPage(id, tab = 'tools') {
  const x = await api('GET', `/systems/${id}`);
  const tabs = [['tools', 'Tools'], ['connect', 'Connect'], ...(isAdmin() ? [['settings', 'Settings']] : [])];
  const body = { tools: toolsTab, connect: connectTab, settings: settingsTab }[tab] ?? toolsTab;
  return [h(`section.banner.hue-${x.hue}${x.enabled ? '' : '.off'}`, h('a.back', { href: '#/' }, icon('arrow'), 'All systems'),
    h('div.banner-row', plug(x, '.large', morph(id)), h('div', h('h1', x.name), h('p.mono', x.base_url))), h('div.banner-cable', { 'aria-hidden': 'true' }, wire(x.enabled ? '.live' : '.cut'), hubMini())),
  !x.enabled && h('p.note', 'This system is turned off. All MCP connections to it are blocked.'),
  h('nav.tabs', { 'aria-label': x.name }, tabs.map(([k, l]) => h('a', { href: `#/s/${id}/${k}`, 'aria-current': k === tab && 'page' }, k === tab && h('i.tab-blob'), h('span', l)))), body(x)];
}

function toolsTab(x) {
  const actions = isAdmin() && [h('button.btn.primary', { onclick: () => importDialog(x) }, icon('plus'), 'Import endpoints'), h('button.btn', { onclick: () => toolEditor(x) }, 'Add tool')];
  if (!x.tools.length) return h('div.empty', h('div.rail', plug(x), wire(''), h('span.chip.ghost', icon('plus'))), h('h2', 'No tools yet'), h('p', 'Each tool is one API endpoint that the AI can use.'), actions && h('div.actions', actions));
  const live = h('div.summary'), list = h('ul.tool-grid');
  const search = h('input', { type: 'search', placeholder: 'Search tools', 'aria-label': 'Search tools', oninput: () => draw() });
  const count = (a) => x.tools.filter((t) => t.enabled && t.access === a).length;
  const strip = () => { const r = count('read'), w = count('write'); live.replaceChildren(h('div', h('b.big', String(r + w)), h('span', isAdmin() ? `of ${x.tools.length} tools on` : 'tools available')), h('div', meter(r, w, x.tools.length - r - w), h('div.key', h('span', h('i.read'), `${r} read`), h('span', h('i.write'), `${w} write`), isAdmin() && h('span', h('i.rest'), `${x.tools.length - r - w} off`)))); };
  const set = async (tools, enabled) => {
    try { await api('POST', `/systems/${x.id}/tools-enabled`, { ids: tools.map((t) => t.id), enabled }); tools.forEach((t) => { t.enabled = enabled; }); strip(); } catch (e) { toast(e.message); }
    for (const t of tools) { const c = cards.get(t); c.classList.toggle('off', !t.enabled); const box = c.querySelector('[role=switch]'); if (box) box.checked = t.enabled; }
  };
  const toggle = (t, box) => {
    if (box.checked && t.access === 'write') {
      box.checked = false;
      const f = form(async () => { d.close(); await set([t], true); burst(cards.get(t).querySelector('.switch')); }, h('div.rail', chip('AI'), wire('.live.hot'), plug(x)), h('p', 'The AI will be able to change real data through ', h('code', `${t.method} ${t.path}`), '. Only connections allowed to “Read and write” can use it.'));
      const d = modal(`Turn on ${t.name}?`, f, [h('button.btn.primary', { type: 'submit', form: f.id }, 'Turn on'), h('button.btn', { type: 'button', onclick: () => d.close() }, 'Cancel')]);
    } else set([t], box.checked);
  };
  const cards = new Map(x.tools.map((t, i) => [t, h(`li.tool${t.enabled ? '' : '.off'}`, { vars: { '--i': Math.min(i, 14) } },
    h('div.tool-top', t.method ? verb(t.method) : h(`span.verb.${t.access === 'read' ? 'get' : 'put'}`, t.access === 'read' ? 'Read' : 'Write'), h('span.lamp', { 'aria-hidden': 'true' }),
      isAdmin() && h('label.switch', h('input', { type: 'checkbox', role: 'switch', checked: t.enabled, 'aria-label': `Turn on ${t.name}`, onchange: (e) => toggle(t, e.target) }), h('i'))),
    h('h3', t.name), t.path && h('code', t.path), h('p.clamp', t.description),
    isAdmin() && h('div.tool-end', h('button.btn.small', { onclick: () => runDialog(x, t), 'aria-label': `Test ${t.name}` }, icon('play'), 'Test'), h('button.btn.small.quiet', { onclick: () => toolEditor(x, t), 'aria-label': `Edit ${t.name}` }, icon('pencil'), 'Edit')))]));
  const draw = () => {
    const m = x.tools.filter((t) => `${t.name} ${t.path ?? ''} ${t.description}`.toLowerCase().includes(search.value.toLowerCase()));
    list.replaceChildren(...(m.length ? m.map((t) => cards.get(t)) : [h('li.nothing', 'No matching tools.')]));
  };
  strip(); draw();
  return h('div.stack', live, h('div.tools-bar', h('div.search', icon('search'), search), actions, isAdmin() && h('button.btn', { onclick: () => set(x.tools.filter((t) => t.enabled), false) }, 'Turn all off')), list);
}
function importDialog(s) {
  const content = h('div'), foot = h('button.btn.primary', { type: 'submit' }, 'Read endpoints');
  const step1 = form(async (el, f) => {
    const r = await preview(el, f), pick = picker(r.tools);
    const step2 = form(async () => {
      if (!pick.chosen.size) throw new Error('Select at least one endpoint.');
      await api('POST', `/systems/${s.id}/import`, { tools: [...pick.chosen] }); d.close(); toast('Endpoints imported'); refresh();
    }, warningsBox(r.warnings), r.baseUrl && r.baseUrl !== s.base_url && h('p.note', `This document is for ${r.baseUrl}, but this system uses ${s.base_url}.`), pick.el, h('small', 'Tools with the same name will be updated.'));
    content.replaceChildren(step2); foot.setAttribute('form', step2.id); foot.textContent = 'Import endpoints';
  }, sourceFields());
  content.append(step1); foot.setAttribute('form', step1.id);
  const d = modal('Import endpoints', content, foot);
}

const TYPES = [['string', 'Text'], ['number', 'Number'], ['integer', 'Whole number'], ['boolean', 'Yes/No'], ['array', 'List'], ['object', 'Object']];
const PLACES = [['path', 'Path'], ['query', 'Query'], ['header', 'Header'], ['body', 'Body'], ['body_root', 'Whole body']];
const typeOf = (s) => { const t = Array.isArray(s?.type) ? s.type.find((x) => x !== 'null') : s?.type; return TYPES.some(([k]) => k === t) ? t : s?.properties ? 'object' : ''; };
/** Converts form text to a value of the given type. */
function coerce(raw, type, label) {
  if (type === 'number' || type === 'integer') { const n = Number(raw); if (raw.trim() === '' || !Number.isFinite(n)) throw new Error(`"${label}" must be a number.`); return n; }
  if (type === 'boolean') return raw === 'true';
  if (type === 'array' || type === 'object') { try { return JSON.parse(raw); } catch { throw new Error(`"${label}" must be valid JSON.`); } }
  if (type === '') { try { return JSON.parse(raw); } catch { return raw; } }
  return raw;
}

function toolEditor(s, t) {
  const params = structuredClone(t?.params ?? []), box = h('div.stack');
  const editor = (p, open) => {
    const sum = h('summary'), label = () => sum.replaceChildren(h('b', p.name || 'New parameter'), h('small', [PLACES.find(([k]) => k === p.in)[1], p.fixed !== undefined ? 'fixed value' : p.required || p.in === 'path' ? 'required' : ''].filter(Boolean).join(', ')));
    const type = typeOf(p.schema), known = TYPES.concat(type ? [] : [['', 'Keep original schema']]);
    label();
    const el = h('details.param', { open }, sum, h('div.inner',
      h('div.pair', field('Name for the AI', h('input', { value: p.name, oninput: (e) => { p.name = e.target.value.trim(); label(); } })), field('Name in the API', h('input', { value: p.key, oninput: (e) => { p.key = e.target.value; } }), 'Leave empty if it is the same.')),
      h('div.pair', field('Location', select('', PLACES, p.in, { onchange: (e) => { p.in = e.target.value; label(); } })),
        field('Type', select('', known, type, { onchange: (e) => { p.schema = { type: e.target.value, ...(p.schema.description ? { description: p.schema.description } : {}) }; } }))),
      field('Description', h('input', { value: p.schema.description ?? '', oninput: (e) => { p.schema = { ...p.schema, description: e.target.value }; } })),
      field('Fixed value (optional)', h('input', { value: p.fixed === undefined ? '' : typeof p.fixed === 'string' ? p.fixed : JSON.stringify(p.fixed), oninput: (e) => { p.fixedText = e.target.value; } }), 'Always sent and never shown to the AI.'),
      h('div.actions', check('', 'Required', p.required, { onchange: (e) => { p.required = e.target.checked; label(); } }), h('button.btn.plain', { type: 'button', onclick: () => { params.splice(params.indexOf(p), 1); el.remove(); } }, 'Remove parameter'))));
    return el;
  };
  box.append(...params.map((p) => editor(p, false)));
  const method = select('method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((m) => [m, m]), t?.method, { onchange: () => { access.value = ['GET', 'HEAD'].includes(method.value) ? 'read' : 'write'; } });
  const access = select('access', [['read', 'Read'], ['write', 'Write']], t?.access ?? 'read');
  const f = form(async (el) => {
    const list = params.map(({ fixedText, ...p }) => { if (fixedText !== undefined) { if (fixedText === '') delete p.fixed; else p.fixed = coerce(fixedText, typeOf(p.schema), p.name); } return { ...p, key: p.key || p.name }; });
    // Missing path parameters are added automatically so the admin does not enter them twice.
    for (const [, k] of el.path.value.matchAll(/\{([^{}]+)\}/g)) if (!list.some((p) => p.in === 'path' && p.key === k)) list.push({ name: k, key: k, in: 'path', required: true, schema: { type: 'string' } });
    const body = { name: el.tool.value, description: el.description.value, method: method.value, path: el.path.value, access: access.value, body_type: el.body_type.value, params: list };
    await api(t ? 'PUT' : 'POST', `/systems/${s.id}/tools${t ? `/${t.id}` : ''}`, body); d.close(); toast('Tool saved'); refresh();
  }, field('Tool name', input('tool', { value: t?.name ?? '', placeholder: 'search_customers' })), field('Description for the AI', h('textarea', { name: 'description', rows: 3 }, t?.description ?? ''), 'Say when this tool should be used and what it returns.'),
  h('div.pair', field('Method', method), field('Effect', access, 'Choose Read only if no data changes.')), field('Path', input('path', { value: t?.path ?? '', placeholder: '/orders/{id}' })), field('Body format', select('body_type', [['json', 'JSON'], ['form', 'Form (urlencoded)']], t?.body_type)),
  h('div.stack', h('h3', 'Parameters'), box, h('button.btn', { type: 'button', onclick: () => { const p = { name: '', key: '', in: 'query', required: false, schema: { type: 'string' } }; params.push(p); const e = editor(p, true); box.append(e); e.querySelector('input').focus(); } }, 'Add parameter')));
  const d = modal(t ? 'Edit tool' : 'Add tool', f, [h('button.btn.primary', { type: 'submit', form: f.id }, 'Save tool'),
    t && h('button.btn.danger', { type: 'button', onclick: () => { d.close(); confirmDelete(`Delete ${t.name}?`, 'The AI will no longer be able to use this tool.', 'Delete tool', async () => { await api('DELETE', `/systems/${s.id}/tools/${t.id}`); toast('Tool deleted'); refresh(); }); } }, 'Delete')]);
}


function runDialog(s, t) {
  const visible = t.params.filter((p) => p.fixed === undefined), out = h('div.stack', { 'aria-live': 'polite' });
  const controls = visible.map((p) => {
    const type = typeOf(p.schema);
    const c = p.schema.enum ? select('', [['', 'Not sent'], ...p.schema.enum.filter((x) => x !== null).map((x) => [String(x), String(x)])], '') : type === 'boolean' ? select('', [['', 'Not sent'], ['true', 'Ya'], ['false', 'No']], '')
      : type === 'object' || type === 'array' ? h('textarea.mono', { rows: 3, placeholder: type === 'array' ? '[]' : '{}' }) : h('input', { inputmode: type === 'number' || type === 'integer' ? 'decimal' : undefined });
    return { p, type, c };
  });
  const verdict = h('span.verdict'), rail = h('div.rail.run', { 'aria-hidden': 'true' }, chip('AI'), wire(''), hubMini(), wire(''), h('span.end', plug(s), verdict));
  const state = (k) => { rail.dataset.state = k; verdict.replaceChildren(...(k === 'ok' ? [icon('check')] : k === 'bad' ? [icon('x')] : [])); };
  const f = form(async () => {
    state('busy'); out.replaceChildren(h('p.muted', 'Waiting for the API…'));
    try {
      const args = Object.fromEntries(controls.filter(({ c }) => c.value !== '').map(({ p, type, c }) => [p.name, coerce(c.value, type, p.name)]));
      // Keep a minimum duration so the data can be seen travelling.
      const [r] = await Promise.all([api('POST', `/systems/${s.id}/tools/${t.id}/run`, { args }), new Promise((ok) => setTimeout(ok, calm ? 0 : 700))]);
      let text = r.text; try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON */ }
      state(r.ok ? 'ok' : 'bad');
      out.replaceChildren(h('div.answer', h('p', h(`span.${r.ok ? 'ok' : 'bad'}`, r.ok ? 'Success' : 'Failed'), r.status ? ` HTTP ${r.status}` : ''), r.image ? h('img', { src: `data:${r.image.mimeType};base64,${r.image.data}`, alt: 'API response' }) : h('pre', { tabindex: 0 }, text)));
      out.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    } catch (e) { state('bad'); out.replaceChildren(); throw e; }
  }, t.access === 'write' && h('p.note', 'This test will change real data in the system.'),
  controls.length ? controls.map(({ p, c }) => field(`${p.name}${p.required ? ' (required)' : ''}`, c, p.schema.description)) : h('p', 'This tool needs no input.'));
  modal(`Test ${t.name}`, h('div.stack', rail, f, out), h('button.btn.primary', { type: 'submit', form: f.id }, icon('play'), 'Run'));
}

function connectTab(s) {
  const local = /^http:/.test(s.mcp_url), box = h('div.stack', { role: 'tabpanel' });
  const guides = {
    Claude: () => [h('ol.steps', h('li', 'In Claude, open Settings, then Connectors.'), h('li', 'Choose “Add custom connector” and paste the URL above.'), h('li', 'Click Connect, log in to this gateway, then click Allow.')), h('small', 'On Team or Enterprise plans, an owner has to add the connector first.')],
    'Claude Code': () => [h('p', 'Run this command, then type /mcp to log in.'), copyBox(`claude mcp add --transport http ${s.slug} ${s.mcp_url}`, true)],
    ChatGPT: () => [h('p', 'Turn on Developer mode in ChatGPT settings, add a new MCP app or connector, paste the URL above and choose OAuth.'), h('small', 'Menu names and supported plans depend on your ChatGPT account.')],
    'Cursor & others': () => [h('p', 'Add this to the MCP configuration file of the app:'), copyBox(JSON.stringify({ mcpServers: { [s.slug]: { url: s.mcp_url } } }, null, 2), true), h('p', 'If the app does not support OAuth login, create a token and send it as the header ', h('code', 'Authorization: Bearer <token>'), '.'), h('button.btn', { onclick: () => tokenDialog([s], s.id) }, 'Create token')],
  };
  const bar = h('div.apps', { role: 'tablist', 'aria-label': 'Apps' });
  const show = (k) => { bar.replaceChildren(...Object.keys(guides).map((x) => h('button', { role: 'tab', type: 'button', 'aria-selected': String(x === k), onclick: () => { show(x); bar.querySelector('[aria-selected=true]').focus(); } }, chip(x), h('span', x)))); box.replaceChildren(...guides[k]()); };
  show('Claude');
  return h('div.connect', h('section.sheet.stack', h('div.rail', chip('Claude'), wire('.live'), hubMini(), wire('.live'), plug(s)), h('h2', 'MCP URL for this system'), copyBox(s.mcp_url), local && h('p.note', 'This URL only works from this computer. Claude and ChatGPT need the gateway on a public domain with HTTPS.')),
    h('section.sheet.stack', h('h2', 'Connect from an app'), bar, box));
}

function settingsTab(s) {
  return h('div.settings', h('section.sheet', form(async (el) => { await api('PUT', `/systems/${s.id}`, readSystem(el)); toast('Settings saved'); refresh(); }, systemFields(s), h('div.actions', h('button.btn.primary', 'Save settings')))),
    h('section.sheet.stack', h('h2', s.enabled ? 'Turn off or delete' : 'Turn on or delete'), h('p', 'Turning a system off blocks every connection but keeps its settings. Deleting removes its tools, credential and connections for good.'),
      h('div.actions', h('button.btn', { onclick: async () => { try { await api('POST', `/systems/${s.id}/enabled`, { enabled: !s.enabled }); toast(s.enabled ? 'System turned off' : 'System turned on'); refresh(); } catch (e) { toast(e.message); } } }, s.enabled ? 'Turn system off' : 'Turn system on'),
        h('button.btn.danger', { onclick: () => confirmDelete(`Delete ${s.name}?`, 'All tools, the credential and the MCP connections of this system will be removed. Past logs are kept.', 'Delete system', async () => { await api('DELETE', `/systems/${s.id}`); toast('System deleted'); location.hash = '#/'; }) }, 'Delete system'))));
}

// ---------- Connections ----------

function tokenDialog(systems, chosen) {
  const content = h('div'), foot = h('div.actions');
  const f = form(async (el) => {
    const r = await api('POST', '/connections', { system_id: el.system.value, name: el.label.value, days: Number(el.days.value), can_write: el.write.checked });
    content.replaceChildren(h('div.stack', h('div.note', 'Copy this token now. It will not be shown again.'), copyBox(r.token, true), h('p', 'Example configuration:'), copyBox(JSON.stringify({ mcpServers: { [r.slug]: { url: r.mcp_url, headers: { Authorization: `Bearer ${r.token}` } } } }, null, 2), true)));
    foot.replaceChildren(h('button.btn.primary', { type: 'button', onclick: () => { d.close(); refresh(); } }, 'Done'));
  }, h('p', 'For apps that do not support OAuth login. Anyone holding this token can use the system on your behalf.'), field('Systems', select('system', systems.map((s) => [s.id, s.name]), chosen)), field('Token name', input('label', { placeholder: 'Cursor on office laptop' })),
  field('Valid for', select('days', [['30', '30 days'], ['90', '90 days'], ['365', '1 year']], '90')), check('write', 'Allow write tools', false));
  content.append(f); foot.append(h('button.btn.primary', { type: 'submit', form: f.id }, 'Create token'));
  const d = modal('Create token', content, foot);
}

async function connectionsPage() {
  const [list, systems] = await Promise.all([api('GET', '/connections'), api('GET', '/systems')]);
  const add = systems.length > 0 && h('button.btn.primary', { onclick: () => tokenDialog(systems) }, icon('plus'), 'Create token');
  if (!list.length) return [head('Connections'), h('div.empty', h('div.rail', chip('Claude'), wire('.cut'), hubMini()), h('h2', 'No apps connected yet'), h('p', 'Open a system and choose the Connect tab to get its MCP URL and the steps.'), h('div.actions', h('a.btn.primary', { href: '#/' }, 'View systems'), systems.length > 0 && h('button.btn', { onclick: () => tokenDialog(systems) }, 'Create token')))];
  return [head('Connections', 'Apps that can use your systems through this gateway.', add),
    h('ul.links', list.map((c, i) => {
      const cable = wire(c.can_write ? '.live.hot' : '.live'), sys = systems.find((x) => x.id === c.system_id) ?? { name: c.system_name, hue: 0 };
      const li = h('li.sheet.linkcard', { vars: { '--i': Math.min(i, 12) } }, h('div.rail', chip(c.name), cable, plug(sys)),
        h('div.main', h('h2', c.name), h('p', c.system_name, ', ', c.can_write ? 'read and write' : 'read only'), h('small', `${c.mine ? 'You' : c.user_name}. Last used: ${when(c.last_used_at)}.`), h('small', `${c.manual ? 'Token expires' : 'Expires if unused by'} ${fmtDay.format(new Date(c.expires_at))}.`)),
        h('button.btn.small.danger', { 'aria-label': `Disconnect ${c.name}`, onclick: () => confirmDelete(`Disconnect ${c.name}?`, `This app immediately loses access to ${c.system_name}.`, 'Disconnect', async () => { await api('DELETE', `/connections/${c.id}`); toast('Disconnected'); cable.className = 'wire cut snap'; setTimeout(refresh, calm ? 0 : 900); }) }, icon('cut'), 'Disconnect'));
      return li;
    }))];
}

// ---------- Log ----------

async function logPage() {
  const [systems, st] = await Promise.all([api('GET', '/systems'), api('GET', '/stats')]);
  const box = h('div.stack'), sys = select('', [['', 'All systems'], ...systems.map((x) => [x.id, x.name])], '', { onchange: () => load(), 'aria-label': 'Systems' });
  const failed = h('input', { type: 'checkbox', onchange: () => load() });
  const item = (l) => h('details.log', h('summary', h(`span.dot.${l.ok ? 'good' : 'fail'}`, icon(l.ok ? 'check' : 'x')), h('span.what', h('b', l.tool_name), h('small', l.system_name)), h('small.who', l.user_name ?? 'Deleted user'), h('span.right', h(`span.${l.ok ? 'ok' : 'bad'}`, l.ok ? 'Success' : 'Failed'), h('small', when(l.created_at)))),
    h('div.body', h('p', kind(l.access), ' ', h('code', l.request)), h('small', `${l.status ? `HTTP ${l.status}, ` : ''}${l.duration_ms} ms, through ${l.source}`), h('pre', { tabindex: 0 }, JSON.stringify(l.args, null, 2)), l.error && h('div.error', l.error)));
  const load = async (before) => {
    try {
      const rows = await api('GET', `/logs?${new URLSearchParams({ system: sys.value, failed: failed.checked ? '1' : '', before: before ?? '' })}`);
      const more = rows.length === 50 && h('button.btn', { onclick: (e) => { e.target.remove(); load(rows.at(-1).id); } }, 'Show older calls');
      const list = rows.length ? h('ul.timeline', rows.map((l, i) => h('li', { vars: { '--i': Math.min(i, 14) } }, item(l)))) : h('div.empty', h('p', before ? 'No more logs.' : 'No matching calls.'));
      if (before) box.append(list, more || ''); else box.replaceChildren(list, more || '');
    } catch (e) { toast(e.message); }
  };
  await load();
  const most = st.top[0]?.n ?? 1, total = h('b.big');
  countUp(total, st.total);
  return [head('Log', 'Calls from AI and dashboard tests in the last 24 hours.', isAdmin() && h('a.btn', { href: '#/tv' }, icon('play'), 'TV display')),
    h('section.dash', h('div.sheet.wide', h('div.lead', total, h('span', 'calls')), hourChart(st.hours)), h('div.sheet.center', h('h2', 'Success rate'), ring(st.ok, st.total), h('small', st.total ? `Typical time ${st.median_ms} ms` : 'No data yet')),
      h('div.sheet', h('h2', 'Most used'), st.top.length ? h('ol.top5', st.top.map((x, i) => h('li', { vars: { '--v': x.n / most, '--i': i } }, h('span', { title: `${x.tool_name}, ${x.system_name}` }, x.tool_name, h('small', ` ${x.system_name}`)), h('b', String(x.n)), h('i')))) : h('p.muted', 'The tools you use will appear here.'))),
    h('div.tools-bar', sys, h('label.check', failed, 'Failed only')), box];
}

// ---------- TV display ----------

async function screensPage() {
  const list = await api('GET', '/screens');
  const open = () => h('a.btn', { href: '/tv', target: '_blank', rel: 'noopener' }, icon('play'), 'Open on this screen');
  const add = () => h('button.btn.primary', { onclick: screenDialog }, icon('plus'), 'Connect a TV');
  return [head('TV display', 'A live map of every call, made for a big screen.', h('div.actions', add(), open()), ['#/log', 'Log']),
    h('section.hero.tv-hero', h('div.tv-set', { 'aria-hidden': 'true' }, demoStage()),
      h('ol.steps', h('li', 'On the TV, open its web browser and go to ', h('b', `${location.host}/tv`)), h('li', 'The TV shows a 6-character code'), h('li', 'Choose “Connect a TV” here and enter the code'))),
    list.length > 0 && h('ul.links', list.map((x, i) => h('li.sheet.linkcard', { vars: { '--i': Math.min(i, 12) } }, h('div.rail', h('span.tv-mini'), wire(x.online ? '.live' : '.cut'), hubMini()),
      h('div.main', h('h2', x.name), h('p', x.online ? h('span.ok', 'Showing now') : 'Not showing'), h('small', x.online ? `Connected ${fmtDay.format(new Date(x.created_at))}.` : `Last seen: ${when(x.last_seen_at)}.`)),
      h('button.btn.small.danger', { 'aria-label': `Remove ${x.name}`, onclick: () => confirmDelete(`Remove ${x.name}?`, 'This screen stops showing the live map immediately. You can connect it again with a new code.', 'Remove screen', async () => { await api('DELETE', `/screens/${x.id}`); toast('Screen removed'); await refresh(); }) }, icon('cut'), 'Remove'))))];
}
function screenDialog() {
  const f = form(async (el) => { await api('POST', '/screens', { code: el.code.value, name: el.name.value }); d.close(); toast('Screen connected'); setTimeout(refresh, 3500); await refresh(); },
    field('Code on the TV', input('code', { required: true, maxlength: 9, autocapitalize: 'characters', spellcheck: 'false', class: 'code-input', placeholder: 'ABC234' }), 'Only enter a code from a screen you can see.'),
    field('Screen name', input('name', { required: true, maxlength: 60, placeholder: 'Office lobby' })));
  const d = modal('Connect a TV', f, h('button.btn.primary', { type: 'submit', form: f.id }, 'Connect screen'));
}

// ---------- Users & account ----------
async function usersPage() {
  const [users, systems] = await Promise.all([api('GET', '/users'), api('GET', '/systems')]);
  const edit = (u) => {
    const access = h('fieldset.choices', h('legend', 'Systems this user can use'), systems.length ? systems.map((s) => check('sys', s.name, u?.system_ids.includes(s.id), { value: s.id })) : h('p', 'No systems yet.'));
    const adminNote = h('p.muted', 'Admins can use and manage every system.');
    const role = select('role', [['member', 'Member'], ['admin', 'Admin']], u?.role ?? 'member', { onchange: () => sync() });
    const sync = () => { access.hidden = role.value === 'admin'; adminNote.hidden = !access.hidden; };
    sync();
    const f = form(async (el, node) => {
      await api(u ? 'PUT' : 'POST', `/users${u ? `/${u.id}` : ''}`, { name: el.name.value, email: el.email?.value, role: role.value, password: el.password.value, active: el.active ? el.active.checked : true, system_ids: [...node.querySelectorAll('[name=sys]:checked')].map((x) => x.value) });
      d.close(); toast('User saved'); refresh();
    }, field('Name', input('name', { value: u?.name ?? '' })), !u && field('Email', input('email', { type: 'email' })), field(u ? 'New password (optional)' : 'Temporary password', input('password', { type: 'password', autocomplete: 'new-password' }), 'At least 10 characters.'),
    field('Role', role), adminNote, access, u && check('active', 'Active account', u.active));
    const d = modal(u ? u.email : 'Add user', f, h('button.btn.primary', { type: 'submit', form: f.id }, 'Save user'));
  };
  return [head('Users', null, h('button.btn.primary', { onclick: () => edit() }, icon('plus'), 'Add user')),
    h('ul.people', users.map((u, i) => h(`li.sheet.person${u.active ? '' : '.off'}`, { vars: { '--i': Math.min(i, 12) } }, face(u.name, i), h('div.main', h('h2', u.name), h('span.host', u.email), h('small', u.role === 'admin' ? 'Admin, all systems' : `Member, ${u.system_ids.length} ${u.system_ids.length === 1 ? 'system' : 'systems'}`, !u.active && h('span.bad', '. Inactive'))),
      h('div.mini-plugs', (u.role === 'admin' ? systems : systems.filter((x) => u.system_ids.includes(x.id))).slice(0, 6).map((x) => plug(x, '.tiny', { title: x.name }))), h('button.btn.small', { onclick: () => edit(u), 'aria-label': `Edit ${u.name}` }, icon('pencil'), 'Edit'))))];
}
async function accountPage() {
  return [head(me.name, me.email, h('button.btn', { onclick: async () => { try { await api('POST', '/logout', {}); me = null; history.replaceState(null, '', '/'); start(); } catch (e) { toast(e.message); } } }, icon('out'), 'Log out'), null, face(me.name, 3)),
    h('section.sheet.stack.narrow', h('h2', 'Change password'), form(async (el, f) => { await api('POST', '/password', { current: el.current.value, password: el.password.value }); me = (await api('GET', '/me')).user; f.reset(); toast('Password changed'); },
      field('Current password', input('current', { type: 'password', autocomplete: 'current-password' })), field('New password', input('password', { type: 'password', autocomplete: 'new-password' }), 'At least 10 characters.'), h('button.btn.primary', 'Change password')))];
}

start();
