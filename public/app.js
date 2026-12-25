import { burst, calm, chip, countUp, face, h, hourChart, hubMini, icon, meter, plug, ring, spark, stage, wire } from './visual.js';

// ---------- Asas ----------
const $app = document.getElementById('app');
let me = null;

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers: { 'x-csrf-token': me?.csrf ?? '', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Tiada sambungan ke gateway. Semak internet dan cuba lagi.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && me) { me = null; start(); }
  if (!res.ok) throw new Error(data.error ?? `Ralat ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  if (t.matches(':popover-open')) t.hidePopover();
  t.replaceChildren(icon('check'), msg); t.showPopover();
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidePopover(), 3000);
}
const fmt = new Intl.DateTimeFormat('ms-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('ms-MY', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (s) => (s ? fmt.format(new Date(s)) : 'Belum pernah');
const kind = (access) => h(`span.kind.${access}`, access === 'read' ? 'Baca' : 'Ubah');
const isAdmin = () => me.role === 'admin';

const field = (label, control, hint) => h('label.field', h('span', label), control, hint && h('small', hint));
const input = (name, props = {}) => h('input', { name, autocomplete: 'off', ...props });
const select = (name, options, value, props = {}) => {
  const s = h('select', { name, ...props }, options.map(([v, l]) => h('option', { value: v }, l)));
  s.value = value ?? options[0]?.[0] ?? '';
  return s;
};
const check = (name, label, checked, props = {}) => h('label.check', h('input', { type: 'checkbox', name, checked: !!checked, ...props }), label);

/** Borang yang tunjuk ralat di tempatnya dan halang tekan dua kali. */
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
  const b = h('button.copy-btn', { type: 'button', 'aria-label': `Salin ${text.slice(0, 60)}`, onclick: async () => {
    try { await navigator.clipboard.writeText(text); b.replaceChildren(icon('check')); b.classList.add('done'); toast('Disalin'); setTimeout(() => { b.replaceChildren(icon('copy')); b.classList.remove('done'); }, 1600); } catch { toast('Tidak dapat menyalin. Pilih teks dan salin sendiri.'); }
  } }, icon('copy'));
  return h(`div.copy${wrap ? '.wrap' : ''}`, h('code', { title: text }, text), b);
}

/** Kotak di desktop; panel dari tepi (tablet) atau dari bawah (mobile) melalui CSS. */
function modal(title, content, footer, art) {
  const d = h('dialog.modal', { 'aria-label': title, onclose: () => d.remove(), oncancel: (e) => { e.preventDefault(); d.close(); }, onclick: (e) => { if (e.target === d) d.close(); } },
    h('div.shell', h('span.grab', { 'aria-hidden': 'true' }), h('header', art, h('h2', title), h('button.round', { type: 'button', 'aria-label': 'Tutup', onclick: () => d.close() }, icon('x'))),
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
  const d = modal(title, f, [h('button.btn.danger.primary', { type: 'submit', form: f.id }, label), h('button.btn', { type: 'button', onclick: () => d.close() }, 'Batal')]);
}


const toolText = (x) => (x.total ? [x.read_on && `${x.read_on} baca`, x.write_on && `${x.write_on} ubah`, !x.read_on && !x.write_on && 'Semua tool dimatikan'].filter(Boolean).join(', ') : 'Belum ada tool');
const morph = (id) => ({ vars: { 'view-transition-name': `sys-${id}` } });

// ---------- Rangka & laluan ----------

function shell(...content) {
  const items = [['#/', 'Sistem', 'plug'], ['#/sambungan', 'Sambungan', 'link'], ['#/log', 'Log', 'chart'], ...(isAdmin() ? [['#/pengguna', 'Pengguna', 'users']] : [])];
  const now = location.hash || '#/';
  const active = (p) => (p === '#/' ? now === '#/' || /^#\/(s\/|baru)/.test(now) : now.startsWith(p));
  $app.replaceChildren(
    h('header.top', h('a.brand', { href: '#/' }, hubMini(), h('span', 'MCP Gateway')),
      h('nav.dock', { 'aria-label': 'Utama' }, items.map(([p, l, i]) => h('a', { href: p, 'aria-current': active(p) && 'page' }, active(p) && h('i.blob'), icon(i), h('span', l)))),
      h('a.account', { href: '#/akaun', 'aria-label': `Akaun ${me.name}` }, h('span', me.name), face(me.name, 3))),
    h('main.page', ...content.filter(Boolean)));
}
const head = (title, sub, actions, back, art) => h('div.head', back && h('a.back', { href: back[0] }, icon('arrow'), back[1]), h('div.title', art, h('div', h('h1', title), sub && h('p', sub))), actions);

let nav = 0;
async function route(e) {
  if (!me) return;
  const turn = ++nav, [, a, b, c] = (location.hash || '#/').split('/');
  document.querySelectorAll('dialog').forEach((d) => d.close());
  const pages = { '': systemsPage, baru: newSystemPage, s: () => systemPage(b, c), log: logPage, sambungan: connectionsPage, pengguna: usersPage, akaun: accountPage };
  let view;
  try { view = [await (pages[a ?? ''] ?? systemsPage)()].flat(); } catch (x) {
    view = [h('div.empty', h('div.rail', plug({ name: '?', hue: 0 }), wire('.cut'), hubMini()), h('h1', 'Halaman ini tidak dapat dibuka'), h('p', x.message), h('button.btn', { onclick: route }, 'Cuba lagi'))];
  }
  if (turn !== nav || !me) return;
  const paint = () => { shell(...view); if (e?.type === 'hashchange') scrollTo(0, 0); };
  // Peralihan antara halaman sahaja; muat semula data tidak perlu animasi besar.
  $app.classList.toggle('still', e === 'refresh');
  if (e?.type === 'hashchange' && document.startViewTransition && !calm) { const t = document.startViewTransition(paint); t.finished.catch(() => {}); t.ready.catch(() => {}); await t.updateCallbackDone.catch(() => {}); } else paint();
}
const refresh = async () => { const y = scrollY; await route('refresh'); scrollTo(0, y); };
addEventListener('hashchange', route);

const demoStage = () => stage({ demo: true, systems: ['Stok', 'CRM', 'Invois'].map((name, hue) => ({ name, hue: [0, 2, 1][hue], calls: 9 })), clients: ['Claude', 'ChatGPT', 'Cursor'].map((name) => ({ name })) });
const gate = (...kids) => $app.replaceChildren(h('main.gate', h('div.gate-art', demoStage(), h('p', 'Sistem anda di satu hujung. AI di hujung yang lain.')), h('div.gate-box', ...kids.flat())));

async function start() {
  const r = await api('GET', '/me').catch((e) => ({ error: e.message }));
  if (r.error) return void gate(h('h1', 'Gateway tidak menjawab'), h('p', r.error), h('button.btn.primary', { onclick: start }, 'Cuba lagi'));
  const next = new URLSearchParams(location.search).get('next');
  if (r.user) {
    me = r.user;
    if (next?.startsWith('/authorize?')) return void location.replace(next);
    return route();
  }
  me = null;
  const after = async (path, el, names) => { await api('POST', path, Object.fromEntries(names.map((n) => [n, el[n].value]))); await start(); };
  gate(r.setup
    ? [h('h1', 'Sediakan gateway'), h('p', 'Cipta akaun admin pertama. Kod persediaan ada dalam log server.'),
      form((el) => after('/setup', el, ['code', 'workspace', 'name', 'email', 'password']),
        h('div.pair', field('Kod persediaan', input('code')), field('Nama syarikat', input('workspace', { autocomplete: 'organization' }))), field('Nama anda', input('name', { autocomplete: 'name' })),
        field('E-mel', input('email', { type: 'email', autocomplete: 'username' })), field('Kata laluan', input('password', { type: 'password', autocomplete: 'new-password' }), 'Sekurang-kurangnya 10 aksara.'),
        h('button.btn.primary', 'Cipta akaun admin'))]
    : [h('h1', 'Selamat kembali'), h('p', next ? 'Log masuk dahulu untuk menyambung aplikasi anda.' : 'Log masuk untuk mengurus sistem dan sambungan.'),
      form((el) => after('/login', el, ['email', 'password']), field('E-mel', input('email', { type: 'email', autocomplete: 'username' })),
        field('Kata laluan', input('password', { type: 'password', autocomplete: 'current-password' })), h('button.btn.primary', 'Log masuk'))]);
}

// ---------- Sistem ----------

async function systemsPage() {
  const [list, conns] = await Promise.all([api('GET', '/systems'), api('GET', '/connections')]);
  const add = isAdmin() && h('a.btn.primary', { href: '#/baru' }, icon('plus'), 'Tambah sistem');
  if (!list.length) return h('section.hero', h('div.hero-text', h('h1', isAdmin() ? 'Sambung sistem pertama anda' : 'Belum ada sistem untuk anda'),
    h('p', isAdmin() ? 'Pilih sistem yang ada API. Gateway beri satu URL MCP untuk Claude, ChatGPT atau aplikasi lain.' : 'Minta admin beri anda akses kepada sistem yang diperlukan.'), add), demoStage());

  // Hero menunjukkan sambungan sebenar; aplikasi yang belum disambung kelihatan pudar.
  const names = [...new Set(conns.map((c) => c.name))].slice(0, 4);
  const ghosts = ['Claude', 'ChatGPT', 'Cursor'].filter((n) => !names.some((x) => x.toLowerCase().includes(n.toLowerCase()))).slice(0, Math.max(0, 3 - names.length));
  const clients = [...names.map((name) => ({ name, href: '#/sambungan', calls: 9 })), ...ghosts.map((name) => ({ name, ghost: true, href: `#/s/${list[0].id}/sambung` }))];
  const busy = [...list].sort((a, b) => b.enabled - a.enabled || b.calls - a.calls).slice(0, 5).map((x) => ({ ...x, href: `#/s/${x.id}` }));
  const on = list.filter((x) => x.enabled).length;
  return [h('section.hero', h('div.hero-text', h('h1', on === list.length ? `${on} sistem bersambung` : `${on} daripada ${list.length} sistem bersambung`),
    h('p', names.length ? `${names.length} aplikasi boleh menggunakannya sekarang.` : 'Belum ada aplikasi AI disambung. Buka satu sistem untuk mendapatkan URL MCP.'), add),
  stage({ systems: busy, clients, calls: list.reduce((a, x) => a + x.calls, 0) })),
  h('ul.cards', list.map((x, i) => h(`li.card.hue-${x.hue}${x.enabled ? '' : '.off'}`, { vars: { '--i': i } },
    h('a.socket', { href: `#/s/${x.id}`, 'aria-label': `Buka ${x.name}` }, wire(x.enabled ? '.live' : ''), plug(x, x.enabled ? '' : '.out', morph(x.id)), h('span.outlet', h('i'), h('i'), h('i'))),
    h('div.card-body', h('div', h('h2', h('a', { href: `#/s/${x.id}` }, x.name)), h('span.host', x.enabled ? new URL(x.base_url).host : 'Dimatikan')),
      h('div', meter(x.read_on, x.write_on, isAdmin() ? x.total - x.read_on - x.write_on : 0), h('small', toolText(x))),
      h('div', spark(x.hours), h('small', x.calls ? `${x.calls} panggilan dalam 24 jam` : 'Tiada panggilan dalam 24 jam', x.failed ? h('span.bad', `, ${x.failed} gagal`) : '')),
      copyBox(x.mcp_url)))))];
}

const SOURCES = [['url', 'URL OpenAPI', 'Swagger pun boleh', 'globe'], ['file', 'Fail', 'OpenAPI atau Postman', 'file'], ['curl', 'cURL', 'Tampal satu arahan', 'terminal']];
/** Pilihan sumber import sebagai jubin; medan bertukar ikut pilihan. */
function sourceFields(extra = []) {
  const text = h('textarea.mono', { name: 'content', rows: 6, spellcheck: 'false', placeholder: "curl https://api.contoh.com/v1/orders -H 'Authorization: Bearer ...'" });
  const fileName = h('b', 'Pilih fail'), file = h('input', { type: 'file', accept: '.json,.yaml,.yml', onchange: async () => { const f = file.files[0]; if (f) { fileName.textContent = f.name; panes.file.dataset.text = await f.text(); } } });
  const panes = {
    url: field('URL dokumen API', input('url', { type: 'url', placeholder: 'https://api.contoh.com/openapi.json' })),
    file: h('label.drop', icon('file'), fileName, h('small', 'JSON atau YAML, maksimum 10 MB'), file),
    curl: field('Arahan cURL', text, 'Dibaca sahaja, tidak dijalankan.'), manual: h('p.note', 'Anda akan isi butiran sistem dahulu, kemudian tambah tool satu demi satu.'),
  };
  const show = (k) => Object.entries(panes).forEach(([n, p]) => { p.hidden = n !== k; });
  show('url');
  return h('div.form', h('fieldset.tiles', h('legend', 'Dari mana endpoint diambil?'), [...SOURCES, ...extra].map(([k, l, d, i], n) => h(`label.tile.hue-${n + 1}`, h('input', { type: 'radio', name: 'kind', value: k, checked: k === 'url', onchange: () => show(k) }), h('span.tile-art', icon(i)), h('b', l), h('small', d)))), Object.values(panes));
}
const preview = (el, f) => api('POST', '/import/preview', { url: { url: el.url.value }, file: { content: f.querySelector('.drop').dataset.text ?? '' }, curl: { content: el.content.value } }[el.kind.value]);

/** Senarai endpoint untuk dipilih. GET dipilih awal; terlalu banyak tool mengelirukan AI. */
function picker(tools) {
  const reads = tools.filter((t) => t.access === 'read').length;
  const chosen = new Set(tools.length === 1 ? tools : reads <= 20 ? tools.filter((t) => t.access === 'read') : []);
  const number = h('b'), advice = h('span'), bar = h('i'), list = h('div.pick'), search = h('input', { type: 'search', placeholder: 'Cari endpoint', 'aria-label': 'Cari endpoint', oninput: () => draw() });
  const shown = () => tools.filter((t) => `${t.name} ${t.method} ${t.path} ${t.description}`.toLowerCase().includes(search.value.toLowerCase()));
  const tally = () => { number.textContent = chosen.size; bar.style.setProperty('--n', Math.min(100, chosen.size / 20 * 100)); bar.className = chosen.size > 20 ? 'over' : ''; advice.textContent = chosen.size > 20 ? 'Lebih 20 tool boleh mengelirukan AI.' : `daripada ${tools.length} endpoint dipilih`; };
  const draw = () => { list.replaceChildren(...shown().map((t) => h('label', h('input', { type: 'checkbox', checked: chosen.has(t), onchange: (e) => { e.target.checked ? chosen.add(t) : chosen.delete(t); tally(); } }), verb(t.method),
    h('span', h('b', t.name), h('small.mono', t.path), h('small.clamp', t.description.split('\n')[0]))))); tally(); };
  draw();
  return { chosen, el: h('div.stack', h('div.tally', { role: 'status' }, number, h('div', advice, h('div.gauge', bar))), h('div.tools-bar', h('div.search', icon('search'), search), h('button.btn', { type: 'button', onclick: () => { shown().forEach((t) => chosen.add(t)); draw(); } }, 'Pilih semua'), h('button.btn', { type: 'button', onclick: () => { shown().forEach((t) => chosen.delete(t)); draw(); } }, 'Kosongkan')),
    list, h('small', 'Tool baca terus dihidupkan. Tool ubah disimpan dalam keadaan mati sehingga anda hidupkan.')) };
}
const verb = (m) => h(`span.verb.${m.toLowerCase()}`, m === 'DELETE' ? 'DEL' : m);
const warningsBox = (w) => w.length > 0 && h('div.note', w.length === 1 ? w[0] : h('ul.steps', w.slice(0, 12).map((x) => h('li', x)), w.length > 12 && h('li', `dan ${w.length - 12} lagi`)));

function systemFields(s = {}) {
  const c = s.auth_config ?? {}, box = h('div.form');
  const hint = s.has_secret ? 'Sudah disimpan. Biarkan kosong untuk kekalkan.' : 'Disimpan secara encrypted dan tidak dipaparkan semula.';
  const secret = (label) => field(label, input('secret', { type: 'password', autocomplete: 'new-password' }), hint);
  const type = select('auth_type', [['none', 'Tiada'], ['api_key', 'API key'], ['bearer', 'Bearer token'], ['basic', 'Username dan password']], s.auth_type ?? 'none', { onchange: () => draw() });
  const draw = () => box.replaceChildren(...({
    none: [], bearer: [secret('Token')],
    basic: [h('div.pair', field('Username', input('username', { value: c.username ?? '' })), secret('Password'))],
    api_key: [h('div.pair', field('Dihantar melalui', select('key_in', [['header', 'Header'], ['query', 'Query URL']], c.in)), field('Nama header atau query', input('key_name', { value: c.name ?? 'X-API-Key' }))),
      field('Awalan (pilihan)', input('key_prefix', { value: c.prefix ?? '' }), 'Contoh: Token. Hanya untuk header.'), secret('API key')],
  })[type.value]);
  draw();
  const headers = Object.entries(s.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  return h('div.form', h('div.pair', field('Nama sistem', input('name', { value: s.name ?? '' })), field('URL asas API', input('base_url', { type: 'url', value: s.base_url ?? '', placeholder: 'https://api.contoh.com/v1' }))),
    field('Panduan untuk AI (pilihan)', h('textarea', { name: 'description', rows: 3, placeholder: 'Contoh: Sistem inventori gudang. Harga dalam sen.' }, s.description ?? ''), 'Terangkan kegunaan sistem dan perkara yang AI perlu tahu.'),
    field('Pengesahan API', type), box,
    h('details.param', { open: !!headers }, h('summary', h('b', 'Header tambahan')), h('div.inner', field('Satu baris setiap header', h('textarea.mono', { name: 'headers', rows: 3, placeholder: 'X-Company-Id: 12' }, headers), 'Jangan letak kredential di sini.'))));
}
const readSystem = (el) => ({
  name: el.name.value, base_url: el.base_url.value, description: el.description.value, auth_type: el.auth_type.value, secret: el.secret?.value,
  auth_config: { username: el.username?.value, in: el.key_in?.value, name: el.key_name?.value, prefix: el.key_prefix?.value },
  headers: Object.fromEntries(el.headers.value.split('\n').filter((l) => l.trim()).map((l) => { const i = l.indexOf(':'); if (i < 1) throw new Error(`Header "${l}" mesti dalam bentuk Nama: nilai.`); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })),
});


async function newSystemPage() {
  const wrap = h('div.wizard'), track = h('ol.track');
  const steps = ['Sumber', 'Endpoint', 'Butiran'];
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
  }, sourceFields([['manual', 'Manual', 'Isi sendiri', 'pencil']]), h('div.actions', h('button.btn.primary', 'Teruskan')));
  const views = [
    () => h('section.sheet', source),
    () => h('section.sheet', form(async () => { if (!pick.chosen.size) throw new Error('Pilih sekurang-kurangnya satu endpoint.'); go(2); }, warningsBox(result.warnings), pick.el, h('div.actions', h('button.btn.primary', 'Teruskan'), h('button.btn', { type: 'button', onclick: () => go(0) }, 'Kembali')))),
    () => (details ??= h('section.sheet', form(async (el) => {
      const x = await api('POST', '/systems', { ...readSystem(el), tools: pick ? [...pick.chosen] : [] });
      await joined(el.name.value); location.hash = `#/s/${x.id}${pick ? '/sambung' : ''}`;
    }, systemFields({ name: result?.name, base_url: result?.baseUrl, auth_type: result?.auth?.type, auth_config: result?.auth?.config }), h('div.actions', h('button.btn.primary', icon('plug'), 'Sambungkan sistem'), h('button.btn', { type: 'button', onclick: () => go(pick ? 1 : 0) }, 'Kembali'))))),
  ];
  /** Momen plug masuk ke soket. */
  const joined = async (name) => {
    const p = plug({ name, hue: 1 }), o = h('span.outlet', h('i'), h('i'), h('i')), say = h('h2', 'Menyambung…');
    wrap.replaceChildren(h('section.sheet.joined', { role: 'status' }, h('div.socket.big', wire('.live'), p, o), say));
    if (!calm) await new Promise((r) => setTimeout(r, 850));
    burst(o); say.textContent = `${name} sudah bersambung`;
    await new Promise((r) => setTimeout(r, calm ? 400 : 1100));
  };
  go(0);
  return [head('Tambah sistem', null, null, ['#/', 'Semua sistem']), track, wrap];
}

async function systemPage(id, tab = 'tools') {
  const x = await api('GET', `/systems/${id}`);
  const tabs = [['tools', 'Tools'], ['sambung', 'Sambung'], ...(isAdmin() ? [['tetapan', 'Tetapan']] : [])];
  const body = { tools: toolsTab, sambung: connectTab, tetapan: settingsTab }[tab] ?? toolsTab;
  return [h(`section.banner.hue-${x.hue}${x.enabled ? '' : '.off'}`, h('a.back', { href: '#/' }, icon('arrow'), 'Semua sistem'),
    h('div.banner-row', plug(x, '.large', morph(id)), h('div', h('h1', x.name), h('p.mono', x.base_url))), h('div.banner-cable', { 'aria-hidden': 'true' }, wire(x.enabled ? '.live' : '.cut'), hubMini())),
  !x.enabled && h('p.note', 'Sistem ini dimatikan. Semua sambungan MCP kepadanya disekat.'),
  h('nav.tabs', { 'aria-label': x.name }, tabs.map(([k, l]) => h('a', { href: `#/s/${id}/${k}`, 'aria-current': k === tab && 'page' }, k === tab && h('i.tab-blob'), h('span', l)))), body(x)];
}

function toolsTab(x) {
  const actions = isAdmin() && [h('button.btn.primary', { onclick: () => importDialog(x) }, icon('plus'), 'Import endpoint'), h('button.btn', { onclick: () => toolEditor(x) }, 'Tambah tool')];
  if (!x.tools.length) return h('div.empty', h('div.rail', plug(x), wire(''), h('span.chip.ghost', icon('plus'))), h('h2', 'Belum ada tool'), h('p', 'Setiap tool ialah satu endpoint API yang boleh digunakan oleh AI.'), actions && h('div.actions', actions));
  const live = h('div.summary'), list = h('ul.tool-grid');
  const search = h('input', { type: 'search', placeholder: 'Cari tool', 'aria-label': 'Cari tool', oninput: () => draw() });
  const count = (a) => x.tools.filter((t) => t.enabled && t.access === a).length;
  const strip = () => { const r = count('read'), w = count('write'); live.replaceChildren(h('div', h('b.big', String(r + w)), h('span', isAdmin() ? `daripada ${x.tools.length} tool hidup` : 'tool tersedia')), h('div', meter(r, w, x.tools.length - r - w), h('div.key', h('span', h('i.read'), `${r} baca`), h('span', h('i.write'), `${w} ubah`), isAdmin() && h('span', h('i.rest'), `${x.tools.length - r - w} mati`)))); };
  const set = async (tools, enabled) => {
    try { await api('POST', `/systems/${x.id}/tools-enabled`, { ids: tools.map((t) => t.id), enabled }); tools.forEach((t) => { t.enabled = enabled; }); strip(); } catch (e) { toast(e.message); }
    for (const t of tools) { const c = cards.get(t); c.classList.toggle('off', !t.enabled); const box = c.querySelector('[role=switch]'); if (box) box.checked = t.enabled; }
  };
  const toggle = (t, box) => {
    if (box.checked && t.access === 'write') {
      box.checked = false;
      const f = form(async () => { d.close(); await set([t], true); burst(cards.get(t).querySelector('.switch')); }, h('div.rail', chip('AI'), wire('.live.hot'), plug(x)), h('p', 'AI akan boleh mengubah data sebenar melalui ', h('code', `${t.method} ${t.path}`), '. Hanya sambungan yang dibenarkan “Baca dan ubah” boleh menggunakannya.'));
      const d = modal(`Hidupkan ${t.name}?`, f, [h('button.btn.primary', { type: 'submit', form: f.id }, 'Hidupkan'), h('button.btn', { type: 'button', onclick: () => d.close() }, 'Batal')]);
    } else set([t], box.checked);
  };
  const cards = new Map(x.tools.map((t, i) => [t, h(`li.tool${t.enabled ? '' : '.off'}`, { vars: { '--i': Math.min(i, 14) } },
    h('div.tool-top', t.method ? verb(t.method) : h(`span.verb.${t.access === 'read' ? 'get' : 'put'}`, t.access === 'read' ? 'Baca' : 'Ubah'), h('span.lamp', { 'aria-hidden': 'true' }),
      isAdmin() && h('label.switch', h('input', { type: 'checkbox', role: 'switch', checked: t.enabled, 'aria-label': `Hidupkan ${t.name}`, onchange: (e) => toggle(t, e.target) }), h('i'))),
    h('h3', t.name), t.path && h('code', t.path), h('p.clamp', t.description),
    isAdmin() && h('div.tool-end', h('button.btn.small', { onclick: () => runDialog(x, t), 'aria-label': `Uji ${t.name}` }, icon('play'), 'Uji'), h('button.btn.small.quiet', { onclick: () => toolEditor(x, t), 'aria-label': `Ubah ${t.name}` }, icon('pencil'), 'Ubah')))]));
  const draw = () => {
    const m = x.tools.filter((t) => `${t.name} ${t.path ?? ''} ${t.description}`.toLowerCase().includes(search.value.toLowerCase()));
    list.replaceChildren(...(m.length ? m.map((t) => cards.get(t)) : [h('li.nothing', 'Tiada tool yang sepadan.')]));
  };
  strip(); draw();
  return h('div.stack', live, h('div.tools-bar', h('div.search', icon('search'), search), actions, isAdmin() && h('button.btn', { onclick: () => set(x.tools.filter((t) => t.enabled), false) }, 'Matikan semua')), list);
}
function importDialog(s) {
  const content = h('div'), foot = h('button.btn.primary', { type: 'submit' }, 'Baca endpoint');
  const step1 = form(async (el, f) => {
    const r = await preview(el, f), pick = picker(r.tools);
    const step2 = form(async () => {
      if (!pick.chosen.size) throw new Error('Pilih sekurang-kurangnya satu endpoint.');
      await api('POST', `/systems/${s.id}/import`, { tools: [...pick.chosen] }); d.close(); toast('Endpoint diimport'); refresh();
    }, warningsBox(r.warnings), r.baseUrl && r.baseUrl !== s.base_url && h('p.note', `Dokumen ini untuk ${r.baseUrl}, tetapi sistem ini guna ${s.base_url}.`), pick.el, h('small', 'Tool dengan nama yang sama akan dikemas kini.'));
    content.replaceChildren(step2); foot.setAttribute('form', step2.id); foot.textContent = 'Import endpoint';
  }, sourceFields());
  content.append(step1); foot.setAttribute('form', step1.id);
  const d = modal('Import endpoint', content, foot);
}

const TYPES = [['string', 'Teks'], ['number', 'Nombor'], ['integer', 'Nombor bulat'], ['boolean', 'Ya/Tidak'], ['array', 'Senarai'], ['object', 'Objek']];
const PLACES = [['path', 'Path'], ['query', 'Query'], ['header', 'Header'], ['body', 'Body'], ['body_root', 'Seluruh body']];
const typeOf = (s) => { const t = Array.isArray(s?.type) ? s.type.find((x) => x !== 'null') : s?.type; return TYPES.some(([k]) => k === t) ? t : s?.properties ? 'object' : ''; };
/** Tukar teks borang kepada nilai ikut jenis. */
function coerce(raw, type, label) {
  if (type === 'number' || type === 'integer') { const n = Number(raw); if (raw.trim() === '' || !Number.isFinite(n)) throw new Error(`"${label}" mesti nombor.`); return n; }
  if (type === 'boolean') return raw === 'true';
  if (type === 'array' || type === 'object') { try { return JSON.parse(raw); } catch { throw new Error(`"${label}" mesti JSON yang sah.`); } }
  if (type === '') { try { return JSON.parse(raw); } catch { return raw; } }
  return raw;
}

function toolEditor(s, t) {
  const params = structuredClone(t?.params ?? []), box = h('div.stack');
  const editor = (p, open) => {
    const sum = h('summary'), label = () => sum.replaceChildren(h('b', p.name || 'Parameter baharu'), h('small', [PLACES.find(([k]) => k === p.in)[1], p.fixed !== undefined ? 'nilai tetap' : p.required || p.in === 'path' ? 'wajib' : ''].filter(Boolean).join(', ')));
    const type = typeOf(p.schema), known = TYPES.concat(type ? [] : [['', 'Ikut skema asal']]);
    label();
    const el = h('details.param', { open }, sum, h('div.inner',
      h('div.pair', field('Nama untuk AI', h('input', { value: p.name, oninput: (e) => { p.name = e.target.value.trim(); label(); } })), field('Nama dalam API', h('input', { value: p.key, oninput: (e) => { p.key = e.target.value; } }), 'Kosongkan jika sama.')),
      h('div.pair', field('Lokasi', select('', PLACES, p.in, { onchange: (e) => { p.in = e.target.value; label(); } })),
        field('Jenis', select('', known, type, { onchange: (e) => { p.schema = { type: e.target.value, ...(p.schema.description ? { description: p.schema.description } : {}) }; } }))),
      field('Penerangan', h('input', { value: p.schema.description ?? '', oninput: (e) => { p.schema = { ...p.schema, description: e.target.value }; } })),
      field('Nilai tetap (pilihan)', h('input', { value: p.fixed === undefined ? '' : typeof p.fixed === 'string' ? p.fixed : JSON.stringify(p.fixed), oninput: (e) => { p.fixedText = e.target.value; } }), 'Sentiasa dihantar dan tidak ditunjukkan kepada AI.'),
      h('div.actions', check('', 'Wajib', p.required, { onchange: (e) => { p.required = e.target.checked; label(); } }), h('button.btn.plain', { type: 'button', onclick: () => { params.splice(params.indexOf(p), 1); el.remove(); } }, 'Buang parameter'))));
    return el;
  };
  box.append(...params.map((p) => editor(p, false)));
  const method = select('method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((m) => [m, m]), t?.method, { onchange: () => { access.value = ['GET', 'HEAD'].includes(method.value) ? 'read' : 'write'; } });
  const access = select('access', [['read', 'Baca'], ['write', 'Ubah']], t?.access ?? 'read');
  const f = form(async (el) => {
    const list = params.map(({ fixedText, ...p }) => { if (fixedText !== undefined) { if (fixedText === '') delete p.fixed; else p.fixed = coerce(fixedText, typeOf(p.schema), p.name); } return { ...p, key: p.key || p.name }; });
    // Parameter path yang tertinggal ditambah sendiri supaya admin tak perlu isi dua kali.
    for (const [, k] of el.path.value.matchAll(/\{([^{}]+)\}/g)) if (!list.some((p) => p.in === 'path' && p.key === k)) list.push({ name: k, key: k, in: 'path', required: true, schema: { type: 'string' } });
    const body = { name: el.tool.value, description: el.description.value, method: method.value, path: el.path.value, access: access.value, body_type: el.body_type.value, params: list };
    await api(t ? 'PUT' : 'POST', `/systems/${s.id}/tools${t ? `/${t.id}` : ''}`, body); d.close(); toast('Tool disimpan'); refresh();
  }, field('Nama tool', input('tool', { value: t?.name ?? '', placeholder: 'cari_pelanggan' })), field('Penerangan untuk AI', h('textarea', { name: 'description', rows: 3 }, t?.description ?? ''), 'Nyatakan bila tool ini patut digunakan dan apa yang dipulangkan.'),
  h('div.pair', field('Method', method), field('Kesan', access, 'Pilih Baca hanya jika tiada data berubah.')), field('Path', input('path', { value: t?.path ?? '', placeholder: '/orders/{id}' })), field('Format body', select('body_type', [['json', 'JSON'], ['form', 'Form (urlencoded)']], t?.body_type)),
  h('div.stack', h('h3', 'Parameter'), box, h('button.btn', { type: 'button', onclick: () => { const p = { name: '', key: '', in: 'query', required: false, schema: { type: 'string' } }; params.push(p); const e = editor(p, true); box.append(e); e.querySelector('input').focus(); } }, 'Tambah parameter')));
  const d = modal(t ? 'Ubah tool' : 'Tambah tool', f, [h('button.btn.primary', { type: 'submit', form: f.id }, 'Simpan tool'),
    t && h('button.btn.danger', { type: 'button', onclick: () => { d.close(); confirmDelete(`Padam ${t.name}?`, 'AI tidak lagi boleh menggunakan tool ini.', 'Padam tool', async () => { await api('DELETE', `/systems/${s.id}/tools/${t.id}`); toast('Tool dipadam'); refresh(); }); } }, 'Padam')]);
}


function runDialog(s, t) {
  const visible = t.params.filter((p) => p.fixed === undefined), out = h('div.stack', { 'aria-live': 'polite' });
  const controls = visible.map((p) => {
    const type = typeOf(p.schema);
    const c = p.schema.enum ? select('', [['', 'Tidak dihantar'], ...p.schema.enum.filter((x) => x !== null).map((x) => [String(x), String(x)])], '') : type === 'boolean' ? select('', [['', 'Tidak dihantar'], ['true', 'Ya'], ['false', 'Tidak']], '')
      : type === 'object' || type === 'array' ? h('textarea.mono', { rows: 3, placeholder: type === 'array' ? '[]' : '{}' }) : h('input', { inputmode: type === 'number' || type === 'integer' ? 'decimal' : undefined });
    return { p, type, c };
  });
  const verdict = h('span.verdict'), rail = h('div.rail.run', { 'aria-hidden': 'true' }, chip('AI'), wire(''), hubMini(), wire(''), h('span.end', plug(s), verdict));
  const state = (k) => { rail.dataset.state = k; verdict.replaceChildren(...(k === 'ok' ? [icon('check')] : k === 'bad' ? [icon('x')] : [])); };
  const f = form(async () => {
    state('busy'); out.replaceChildren(h('p.muted', 'Menunggu jawapan API…'));
    try {
      const args = Object.fromEntries(controls.filter(({ c }) => c.value !== '').map(({ p, type, c }) => [p.name, coerce(c.value, type, p.name)]));
      // Beri masa minimum supaya perjalanan data sempat dilihat.
      const [r] = await Promise.all([api('POST', `/systems/${s.id}/tools/${t.id}/run`, { args }), new Promise((ok) => setTimeout(ok, calm ? 0 : 700))]);
      let text = r.text; try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* bukan JSON */ }
      state(r.ok ? 'ok' : 'bad');
      out.replaceChildren(h('div.answer', h('p', h(`span.${r.ok ? 'ok' : 'bad'}`, r.ok ? 'Berjaya' : 'Gagal'), r.status ? ` HTTP ${r.status}` : ''), r.image ? h('img', { src: `data:${r.image.mimeType};base64,${r.image.data}`, alt: 'Jawapan API' }) : h('pre', { tabindex: 0 }, text)));
      out.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    } catch (e) { state('bad'); out.replaceChildren(); throw e; }
  }, t.access === 'write' && h('p.note', 'Ujian ini akan mengubah data sebenar dalam sistem.'),
  controls.length ? controls.map(({ p, c }) => field(`${p.name}${p.required ? ' (wajib)' : ''}`, c, p.schema.description)) : h('p', 'Tool ini tidak perlukan input.'));
  modal(`Uji ${t.name}`, h('div.stack', rail, f, out), h('button.btn.primary', { type: 'submit', form: f.id }, icon('play'), 'Jalankan'));
}

function connectTab(s) {
  const local = /^http:/.test(s.mcp_url), box = h('div.stack', { role: 'tabpanel' });
  const guides = {
    Claude: () => [h('ol.steps', h('li', 'Dalam Claude, buka Settings, kemudian Connectors.'), h('li', 'Pilih “Add custom connector” dan tampal URL di atas.'), h('li', 'Tekan Connect, log masuk ke gateway ini, kemudian tekan Benarkan.')), h('small', 'Untuk akaun Team atau Enterprise, owner perlu tambah connector itu dahulu.')],
    'Claude Code': () => [h('p', 'Jalankan arahan ini, kemudian taip /mcp untuk log masuk.'), copyBox(`claude mcp add --transport http ${s.slug} ${s.mcp_url}`, true)],
    ChatGPT: () => [h('p', 'Hidupkan Developer mode dalam tetapan ChatGPT, tambah app atau connector MCP baharu, tampal URL di atas dan pilih OAuth.'), h('small', 'Nama menu dan pelan yang disokong bergantung kepada akaun ChatGPT anda.')],
    'Cursor & lain-lain': () => [h('p', 'Tambah dalam fail konfigurasi MCP aplikasi itu:'), copyBox(JSON.stringify({ mcpServers: { [s.slug]: { url: s.mcp_url } } }, null, 2), true), h('p', 'Jika aplikasi tidak menyokong login OAuth, cipta token dan hantar sebagai header ', h('code', 'Authorization: Bearer <token>'), '.'), h('button.btn', { onclick: () => tokenDialog([s], s.id) }, 'Cipta token')],
  };
  const bar = h('div.apps', { role: 'tablist', 'aria-label': 'Aplikasi' });
  const show = (k) => { bar.replaceChildren(...Object.keys(guides).map((x) => h('button', { role: 'tab', type: 'button', 'aria-selected': String(x === k), onclick: () => { show(x); bar.querySelector('[aria-selected=true]').focus(); } }, chip(x), h('span', x)))); box.replaceChildren(...guides[k]()); };
  show('Claude');
  return h('div.connect', h('section.sheet.stack', h('div.rail', chip('Claude'), wire('.live'), hubMini(), wire('.live'), plug(s)), h('h2', 'URL MCP untuk sistem ini'), copyBox(s.mcp_url), local && h('p.note', 'URL ini hanya boleh dicapai dari komputer ini. Claude dan ChatGPT perlukan gateway pada domain awam dengan HTTPS.')),
    h('section.sheet.stack', h('h2', 'Sambung dari aplikasi'), bar, box));
}

function settingsTab(s) {
  return h('div.settings', h('section.sheet', form(async (el) => { await api('PUT', `/systems/${s.id}`, readSystem(el)); toast('Tetapan disimpan'); refresh(); }, systemFields(s), h('div.actions', h('button.btn.primary', 'Simpan tetapan')))),
    h('section.sheet.stack', h('h2', s.enabled ? 'Matikan atau padam' : 'Hidupkan atau padam'), h('p', 'Mematikan sistem menyekat semua sambungan tanpa membuang tetapan. Memadam membuang tool, kredential dan sambungan untuk selamanya.'),
      h('div.actions', h('button.btn', { onclick: async () => { try { await api('POST', `/systems/${s.id}/enabled`, { enabled: !s.enabled }); toast(s.enabled ? 'Sistem dimatikan' : 'Sistem dihidupkan'); refresh(); } catch (e) { toast(e.message); } } }, s.enabled ? 'Matikan sistem' : 'Hidupkan sistem'),
        h('button.btn.danger', { onclick: () => confirmDelete(`Padam ${s.name}?`, 'Semua tool, kredential dan sambungan MCP sistem ini akan dibuang. Log lama dikekalkan.', 'Padam sistem', async () => { await api('DELETE', `/systems/${s.id}`); toast('Sistem dipadam'); location.hash = '#/'; }) }, 'Padam sistem'))));
}

// ---------- Sambungan ----------

function tokenDialog(systems, chosen) {
  const content = h('div'), foot = h('div.actions');
  const f = form(async (el) => {
    const r = await api('POST', '/connections', { system_id: el.system.value, name: el.label.value, days: Number(el.days.value), can_write: el.write.checked });
    content.replaceChildren(h('div.stack', h('div.note', 'Salin token ini sekarang. Ia tidak akan dipaparkan lagi.'), copyBox(r.token, true), h('p', 'Contoh konfigurasi:'), copyBox(JSON.stringify({ mcpServers: { [r.slug]: { url: r.mcp_url, headers: { Authorization: `Bearer ${r.token}` } } } }, null, 2), true)));
    foot.replaceChildren(h('button.btn.primary', { type: 'button', onclick: () => { d.close(); refresh(); } }, 'Selesai'));
  }, h('p', 'Untuk aplikasi yang tidak menyokong login OAuth. Sesiapa yang memegang token ini boleh menggunakan sistem bagi pihak anda.'), field('Sistem', select('system', systems.map((s) => [s.id, s.name]), chosen)), field('Nama token', input('label', { placeholder: 'Cursor di laptop pejabat' })),
  field('Tempoh sah', select('days', [['30', '30 hari'], ['90', '90 hari'], ['365', '1 tahun']], '90')), check('write', 'Benarkan tool ubah', false));
  content.append(f); foot.append(h('button.btn.primary', { type: 'submit', form: f.id }, 'Cipta token'));
  const d = modal('Cipta token', content, foot);
}

async function connectionsPage() {
  const [list, systems] = await Promise.all([api('GET', '/connections'), api('GET', '/systems')]);
  const add = systems.length > 0 && h('button.btn.primary', { onclick: () => tokenDialog(systems) }, icon('plus'), 'Cipta token');
  if (!list.length) return [head('Sambungan'), h('div.empty', h('div.rail', chip('Claude'), wire('.cut'), hubMini()), h('h2', 'Belum ada aplikasi disambung'), h('p', 'Buka satu sistem dan pilih tab Sambung untuk mendapatkan URL MCP serta langkahnya.'), h('div.actions', h('a.btn.primary', { href: '#/' }, 'Lihat sistem'), systems.length > 0 && h('button.btn', { onclick: () => tokenDialog(systems) }, 'Cipta token')))];
  return [head('Sambungan', 'Aplikasi yang boleh menggunakan sistem melalui gateway ini.', add),
    h('ul.links', list.map((c, i) => {
      const cable = wire(c.can_write ? '.live.hot' : '.live'), sys = systems.find((x) => x.id === c.system_id) ?? { name: c.system_name, hue: 0 };
      const li = h('li.sheet.linkcard', { vars: { '--i': Math.min(i, 12) } }, h('div.rail', chip(c.name), cable, plug(sys)),
        h('div.main', h('h2', c.name), h('p', c.system_name, ', ', c.can_write ? 'baca dan ubah' : 'baca sahaja'), h('small', `${c.mine ? 'Anda' : c.user_name}. Kali terakhir: ${when(c.last_used_at)}.`), h('small', `${c.manual ? 'Token luput' : 'Luput jika tidak digunakan'} ${fmtDay.format(new Date(c.expires_at))}.`)),
        h('button.btn.small.danger', { 'aria-label': `Putuskan ${c.name}`, onclick: () => confirmDelete(`Putuskan ${c.name}?`, `Aplikasi ini serta-merta hilang akses kepada ${c.system_name}.`, 'Putuskan', async () => { await api('DELETE', `/connections/${c.id}`); toast('Sambungan diputuskan'); cable.className = 'wire cut snap'; setTimeout(refresh, calm ? 0 : 900); }) }, icon('cut'), 'Putuskan'));
      return li;
    }))];
}

// ---------- Log ----------

async function logPage() {
  const [systems, st] = await Promise.all([api('GET', '/systems'), api('GET', '/stats')]);
  const box = h('div.stack'), sys = select('', [['', 'Semua sistem'], ...systems.map((x) => [x.id, x.name])], '', { onchange: () => load(), 'aria-label': 'Sistem' });
  const failed = h('input', { type: 'checkbox', onchange: () => load() });
  const item = (l) => h('details.log', h('summary', h(`span.dot.${l.ok ? 'good' : 'fail'}`, icon(l.ok ? 'check' : 'x')), h('span.what', h('b', l.tool_name), h('small', l.system_name)), h('small.who', l.user_name ?? 'Pengguna dipadam'), h('span.right', h(`span.${l.ok ? 'ok' : 'bad'}`, l.ok ? 'Berjaya' : 'Gagal'), h('small', when(l.created_at)))),
    h('div.body', h('p', kind(l.access), ' ', h('code', l.request)), h('small', `${l.status ? `HTTP ${l.status}, ` : ''}${l.duration_ms} ms, melalui ${l.source}`), h('pre', { tabindex: 0 }, JSON.stringify(l.args, null, 2)), l.error && h('div.error', l.error)));
  const load = async (before) => {
    try {
      const rows = await api('GET', `/logs?${new URLSearchParams({ system: sys.value, failed: failed.checked ? '1' : '', before: before ?? '' })}`);
      const more = rows.length === 50 && h('button.btn', { onclick: (e) => { e.target.remove(); load(rows.at(-1).id); } }, 'Tunjuk yang lebih lama');
      const list = rows.length ? h('ul.timeline', rows.map((l, i) => h('li', { vars: { '--i': Math.min(i, 14) } }, item(l)))) : h('div.empty', h('p', before ? 'Tiada lagi log.' : 'Tiada panggilan yang sepadan.'));
      if (before) box.append(list, more || ''); else box.replaceChildren(list, more || '');
    } catch (e) { toast(e.message); }
  };
  await load();
  const most = st.top[0]?.n ?? 1, total = h('b.big');
  countUp(total, st.total);
  return [head('Log', 'Panggilan oleh AI dan ujian dashboard dalam 24 jam lepas.'),
    h('section.dash', h('div.sheet.wide', h('div.lead', total, h('span', 'panggilan')), hourChart(st.hours)), h('div.sheet.center', h('h2', 'Kadar berjaya'), ring(st.ok, st.total), h('small', st.total ? `Masa tipikal ${st.median_ms} ms` : 'Belum ada data')),
      h('div.sheet', h('h2', 'Paling kerap'), st.top.length ? h('ol.top5', st.top.map((x, i) => h('li', { vars: { '--v': x.n / most, '--i': i } }, h('span', { title: `${x.tool_name}, ${x.system_name}` }, x.tool_name, h('small', ` ${x.system_name}`)), h('b', String(x.n)), h('i')))) : h('p.muted', 'Tool yang digunakan akan muncul di sini.'))),
    h('div.tools-bar', sys, h('label.check', failed, 'Gagal sahaja')), box];
}

// ---------- Pengguna & akaun ----------
async function usersPage() {
  const [users, systems] = await Promise.all([api('GET', '/users'), api('GET', '/systems')]);
  const edit = (u) => {
    const access = h('fieldset.choices', h('legend', 'Sistem yang boleh digunakan'), systems.length ? systems.map((s) => check('sys', s.name, u?.system_ids.includes(s.id), { value: s.id })) : h('p', 'Belum ada sistem.'));
    const adminNote = h('p.muted', 'Admin boleh guna dan mengurus semua sistem.');
    const role = select('role', [['member', 'Ahli'], ['admin', 'Admin']], u?.role ?? 'member', { onchange: () => sync() });
    const sync = () => { access.hidden = role.value === 'admin'; adminNote.hidden = !access.hidden; };
    sync();
    const f = form(async (el, node) => {
      await api(u ? 'PUT' : 'POST', `/users${u ? `/${u.id}` : ''}`, { name: el.name.value, email: el.email?.value, role: role.value, password: el.password.value, active: el.active ? el.active.checked : true, system_ids: [...node.querySelectorAll('[name=sys]:checked')].map((x) => x.value) });
      d.close(); toast('Pengguna disimpan'); refresh();
    }, field('Nama', input('name', { value: u?.name ?? '' })), !u && field('E-mel', input('email', { type: 'email' })), field(u ? 'Kata laluan baharu (pilihan)' : 'Kata laluan sementara', input('password', { type: 'password', autocomplete: 'new-password' }), 'Sekurang-kurangnya 10 aksara.'),
    field('Peranan', role), adminNote, access, u && check('active', 'Akaun aktif', u.active));
    const d = modal(u ? u.email : 'Tambah pengguna', f, h('button.btn.primary', { type: 'submit', form: f.id }, 'Simpan pengguna'));
  };
  return [head('Pengguna', null, h('button.btn.primary', { onclick: () => edit() }, icon('plus'), 'Tambah pengguna')),
    h('ul.people', users.map((u, i) => h(`li.sheet.person${u.active ? '' : '.off'}`, { vars: { '--i': Math.min(i, 12) } }, face(u.name, i), h('div.main', h('h2', u.name), h('span.host', u.email), h('small', u.role === 'admin' ? 'Admin, semua sistem' : `Ahli, ${u.system_ids.length} sistem`, !u.active && h('span.bad', '. Tidak aktif'))),
      h('div.mini-plugs', (u.role === 'admin' ? systems : systems.filter((x) => u.system_ids.includes(x.id))).slice(0, 6).map((x) => plug(x, '.tiny', { title: x.name }))), h('button.btn.small', { onclick: () => edit(u), 'aria-label': `Ubah ${u.name}` }, icon('pencil'), 'Ubah'))))];
}
async function accountPage() {
  return [head(me.name, me.email, h('button.btn', { onclick: async () => { try { await api('POST', '/logout', {}); me = null; history.replaceState(null, '', '/'); start(); } catch (e) { toast(e.message); } } }, icon('out'), 'Log keluar'), null, face(me.name, 3)),
    h('section.sheet.stack.narrow', h('h2', 'Tukar kata laluan'), form(async (el, f) => { await api('POST', '/password', { current: el.current.value, password: el.password.value }); me = (await api('GET', '/me')).user; f.reset(); toast('Kata laluan ditukar'); },
      field('Kata laluan semasa', input('current', { type: 'password', autocomplete: 'current-password' })), field('Kata laluan baharu', input('password', { type: 'password', autocomplete: 'new-password' }), 'Sekurang-kurangnya 10 aksara.'), h('button.btn.primary', 'Tukar kata laluan')))];
}

start();
