import { html, raw, $, $$, mount, toast, sleep, fmt, modal } from './ui.js';
import { QUIPS, LOGO_SVG, HERO_SVG, pick } from './copy.js';
import { PURPOSES } from './profiles.js';
import { runGpuBench, runVramTest, measureRefreshRate } from './gpuBench.js';
import { HANDS_ON, sniffItems } from './handsOn.js';
import { analyze, EXPECTED_STEP_SEC } from './analyze.js';
import { renderResults, animateResults, buildReport } from './results.js';

const api = window.iic;
const app = $('#app');

const state = {
  purposes: new Set(),
  claims: { cpu: '', gpu: '', ram: '', storage: '' },
  mode: 'quick',
  sys: null,
  results: {},
  handsOn: {},
  sniff: null,
  running: false,
  cancelled: false,
  busyApps: null, // background apps from the last scan
  bgAtStart: [], // apps still open when cooking started
  minersSeen: new Set(),
};

let sysPromise = null; // hardware scan, started at launch (see below)

// ---------------------------------------------------------------- Event log (for the analytics export)
const T0 = performance.now();
const LOG = [];
function logEv(ev, data) {
  LOG.push({ t: Math.round(performance.now() - T0), ev, ...(data !== undefined ? { data } : {}) });
}
logEv('app.start', { userAgent: navigator.userAgent, screen: `${screen.width}x${screen.height}@${devicePixelRatio}x`, cores: navigator.hardwareConcurrency });
const appInfo = api.appInfo().catch(() => ({}));

$('#brand-logo').innerHTML = LOGO_SVG;
$('#brand').onclick = () => {
  if (state.running) return toast('Still cooking! Press “Stop” first if you want to leave.');
  showWelcome();
};

function setStep(step) {
  const order = ['pick', 'cook', 'taste', 'verdict'];
  const idx = order.indexOf(step);
  $$('#steps li').forEach((li, i) => {
    li.classList.toggle('active', i === idx);
    li.classList.toggle('done', idx > i);
  });
}

function show(content, step) {
  setStep(step);
  mount(app, content);
  app.scrollTop = 0;
  app.focus();
  logEv('screen', { step, title: $('h1', app)?.textContent?.trim() });
}

// "Is this safe?" explainer, opened from the welcome screen badge.
function showTrust() {
  modal('🛡️ 100% virus-free & safe', (body, actions, close) => {
    body.innerHTML = String(html`
      <p><b>There’s no harmful code in Is It Cooked?</b> It’s open source: every single line is public on GitHub, so anyone can check exactly what it does.</p>
      <ul class="trust-list">
        <li>✅ No viruses, no ads, no tracking, no account</li>
        <li>✅ Your results never leave this PC unless you save and share them yourself</li>
        <li>✅ It only <b>reads</b> hardware info. The only things it changes are temporary: a test file it deletes right after, and apps you choose to close</li>
        <li>✅ Camera and microphone are only used while you have those tests open, and nothing is recorded</li>
      </ul>
      <p><b>Why did Windows warn me?</b> Windows shows “Unknown publisher” or “Windows protected your PC” for any app that isn’t signed with a paid certificate (hundreds of dollars a year). Lots of free open-source apps get that warning. It’s about the missing certificate, not about what’s inside. Click <b>More info → Run anyway</b>.</p>
      <p class="muted small">Want to double-check? Build it yourself from the source code on GitHub, or scan the file on virustotal.com.</p>`);
    actions.innerHTML = '<button class="btn primary">Got it</button>';
    actions.children[0].onclick = () => close();
  });
}

// ---------------------------------------------------------------- Welcome
function showWelcome() {
  show(html`
    <section class="screen">
      <div class="hero">
        <div>
          <div class="eyebrow">Used PC checker</div>
          <h1>Is it<br/>cooked<span class="q">?</span></h1>
          <p class="lead">Buying a second-hand PC? Tell us what you need it for, let us put it in the oven for a few minutes, and we’ll tell you in plain words if it’s a bargain or a burnt mess.</p>
          <div class="cta">
            <button class="btn primary big" id="go">🍳 Let’s cook</button>
          </div>
          <button class="trust" id="trust">🛡️ 100% virus-free · open source · no tracking <span class="faint">ⓘ</span></button>
          <div class="feature-list">
            ${['🧠 CPU speed & stability', '🎨 Graphics & FPS', '🧮 RAM errors', '💾 Drive health', '🌡️ Overheating', '🔋 Battery wear', '🖥️ Screen Hz & dead pixels', '⌨️ Keyboard, ports, camera', '🪟 Windows license', '🕵️ Fake-listing check'].map((c) => html`<span class="chip">${c}</span>`)}
          </div>
        </div>
        <div class="hero-art">${raw(HERO_SVG)}</div>
      </div>
    </section>`, 'pick');
  $('#go').onclick = showPick;
  $('#trust').onclick = showTrust;
}

// ---------------------------------------------------------------- Pick purposes
function showPick() {
  show(html`
    <section class="screen">
      <div class="eyebrow">Step 1 · Your order</div>
      <h1 class="title">What do you need this PC for?</h1>
      <p class="subtitle">Pick everything that applies. We’ll tell you if it can handle each one.</p>
      <div class="grid cols-3 section" id="purposes">
        ${PURPOSES.map((p) => html`
          <button class="card-pick ${state.purposes.has(p.id) ? 'selected' : ''}" data-id="${p.id}" aria-pressed="${state.purposes.has(p.id)}">
            <span class="check">✓</span>
            <span class="emoji">${p.emoji}</span>
            <span class="name">${p.name}</span>
            <span class="desc">${p.desc}</span>
          </button>`)}
      </div>

      <details class="listing card" ${Object.values(state.claims).some(Boolean) ? 'open' : ''}>
        <summary><span class="arrow">▶</span> 🕵️ Got the listing? Tell us what the seller claimed <span class="muted small">(optional, catches lies)</span></summary>
        <p class="muted small" style="margin-top:10px">Copy it from the ad. We’ll check if what’s inside matches what they said.</p>
        <div class="form-grid">
          <div class="field"><label for="c-cpu">Processor (CPU)</label><input id="c-cpu" data-claim="cpu" placeholder="e.g. i7-12700K or Ryzen 5 5600X" value="${state.claims.cpu}"/></div>
          <div class="field"><label for="c-gpu">Graphics card</label><input id="c-gpu" data-claim="gpu" placeholder="e.g. RTX 3070" value="${state.claims.gpu}"/></div>
          <div class="field"><label for="c-ram">RAM</label><input id="c-ram" data-claim="ram" placeholder="e.g. 16 GB" value="${state.claims.ram}"/></div>
          <div class="field"><label for="c-sto">Storage</label><input id="c-sto" data-claim="storage" placeholder="e.g. 1 TB SSD" value="${state.claims.storage}"/></div>
        </div>
      </details>

      <div class="footer-bar">
        <button class="btn ghost" id="back">← Back</button>
        <span class="spacer"></span>
        <span class="muted small" id="pick-count"></span>
        <button class="btn primary big" id="next"></button>
      </div>
    </section>`, 'pick');

  const update = () => {
    const n = state.purposes.size;
    $('#next').textContent = n ? 'Next →' : 'Skip: just check its health →';
    $('#pick-count').textContent = n ? `${n} selected` : '';
  };
  $$('#purposes .card-pick').forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.id;
      state.purposes.has(id) ? state.purposes.delete(id) : state.purposes.add(id);
      b.classList.toggle('selected', state.purposes.has(id));
      b.setAttribute('aria-pressed', state.purposes.has(id));
      update();
    };
  });
  $$('[data-claim]').forEach((i) => (i.oninput = () => (state.claims[i.dataset.claim] = i.value)));
  $('#back').onclick = showWelcome;
  $('#next').onclick = showMode;
  update();
}

// ---------------------------------------------------------------- Mode
async function showMode() {
  const adminBanner = (isAdmin) =>
    isAdmin === false
      ? html`<div class="banner warn"><span class="icon">🔑</span><p style="flex:1"><b>Want the full picture?</b> Drive age, drive wear and temperatures need admin rights. Without them we’ll still test everything else.</p><button class="btn sm" id="admin">Restart as admin</button></div>`
      : isAdmin
        ? html`<div class="banner info"><span class="icon">🔑</span><p>Running as admin: all checks unlocked.</p></div>`
        : '';

  show(html`
    <section class="screen">
      <div class="eyebrow">Step 1 · Your order</div>
      <h1 class="title">How long should we cook it?</h1>
      <p class="subtitle">The quick one tells you if it’s basically OK. The full one digs for the hidden stuff: worn graphics memory, drives that slow to a crawl, overheating that only shows after a few minutes.</p>
      <div class="grid cols-2 section">
        <button class="card-pick mode-card ${state.mode === 'quick' ? 'selected' : ''}" data-mode="quick">
          <span class="check">✓</span><span class="emoji">⏱️</span><span class="name">Quick taste</span><span class="time">About 2 minutes on a normal PC</span>
          <ul><li>Hardware scan + all speed tests</li><li>12 s graphics test, 1 GB RAM check, 512 MB drive test</li><li>45-second oven (stress) test</li><li>Hands-on checks optional at the end</li></ul>
        </button>
        <button class="card-pick mode-card ${state.mode === 'full' ? 'selected' : ''}" data-mode="full">
          <span class="check">✓</span><span class="emoji">🍗</span><span class="name">Full inspection</span><span class="time">About 5 minutes + hands-on</span>
          <ul><li><b>Extra:</b> graphics memory error test (catches worn / ex-mining cards)</li><li><b>Extra:</b> 2 GB drive test + every byte read back to check for corruption</li><li>30 s graphics test with stutter & heat tracking, 6-pattern RAM test</li><li>2-minute oven test: catches overheating that shows up late</li><li>Guided hands-on checks incl. battery runtime</li><li>Recommended if you’re about to pay</li></ul>
        </button>
      </div>
      <div class="section" id="admin-slot">${adminBanner(state.sys?.isAdmin)}</div>
      <div class="banner" style="margin-top:12px">
        <span class="icon">👨‍🍳</span>
        <p><b>Before you start:</b> plug in the charger (laptops slow down on battery) and don’t panic when the fans get loud. That’s the point. Don’t use the PC while it cooks.</p>
      </div>
      <div class="card section kitchen">
        <div class="row">
          <div style="flex:1;min-width:260px">
            <h2 class="section-title" style="margin:0">🧹 Clear the kitchen first</h2>
            <p class="muted small" style="margin-top:4px">Make sure nothing is running in the background: browsers, games, launchers or big programs. They steal power from the tests and make the PC look slower than it really is.</p>
          </div>
          <button class="btn sm ghost" id="apps-refresh">↻ Check again</button>
          <button class="btn sm" id="apps-all" hidden>Close all</button>
        </div>
        <div class="app-list" id="apps"></div>
        <p class="faint small" id="apps-note" hidden>⚠️ Closing really shuts the app down, background helpers included. Anything unsaved in it is lost, so save first.</p>
      </div>
      <div class="footer-bar">
        <button class="btn ghost" id="back">← Back</button>
        <span class="spacer"></span>
        <button class="btn primary big" id="start">🔥 Start cooking</button>
      </div>
    </section>`, 'pick');

  $$('[data-mode]').forEach((b) => {
    b.onclick = () => {
      state.mode = b.dataset.mode;
      $$('[data-mode]').forEach((x) => x.classList.toggle('selected', x === b));
    };
  });
  $('#back').onclick = showPick;
  $('#start').onclick = startWithCleanKitchen;
  $('#apps-refresh').onclick = refreshApps;
  $('#apps-all').onclick = closeAllApps;
  renderApps();
  const wireAdmin = () => {
    const btn = $('#admin');
    if (btn)
      btn.onclick = async () => {
        btn.disabled = true;
        btn.textContent = 'Waiting for Windows…';
        const ok = await api.restartAsAdmin();
        if (!ok) {
          btn.disabled = false;
          btn.textContent = 'Restart as admin';
          toast('No worries. We’ll run without admin.');
        }
      };
  };
  wireAdmin();
  if (!state.sys) {
    await sysPromise;
    const slot = $('#admin-slot');
    if (slot && state.sys) {
      mount(slot, adminBanner(state.sys.isAdmin));
      wireAdmin();
    }
  }
}

// ---------------------------------------------------------------- Background apps ("clear the kitchen")
const memLabel = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);

function renderApps() {
  const list = $('#apps');
  if (!list) return;
  const apps = state.busyApps;
  $('#apps-all').hidden = !apps?.length;
  $('#apps-note').hidden = !apps?.length;
  if (apps == null) return mount(list, html`<p class="muted small">👀 Checking what’s running…</p>`);
  if (!apps.length) return mount(list, html`<p class="app-clean">✅ Kitchen’s clean. Nothing heavy running in the background.</p>`);
  mount(list, html`${apps.map((a) => html`
    <div class="app-row ${a.kind === 'miner' ? 'miner' : ''}">
      <span class="emoji">${a.emoji}</span>
      <div style="flex:1;min-width:0">
        <div class="nm">${a.name}</div>
        <div class="faint small">${a.kind === 'miner' ? 'Mining crypto on this PC. Big red flag. ' : ''}Using ${a.cpuPct}% CPU · ${memLabel(a.memMB)} RAM${a.count > 1 ? ` · ${a.count} processes` : ''}</div>
      </div>
      ${a.stuck
        ? html`<span class="faint small" title="This app runs with admin rights. Use “Restart as admin” above, or close it yourself.">🔒 Needs admin to close</span>`
        : html`<button class="btn sm" data-close="${a.id}">Close</button>`}
    </div>`)}`);
  $$('[data-close]', list).forEach((b) => (b.onclick = () => closeOne(b.dataset.close)));
}

let appsScan = null;
function refreshApps() {
  state.busyApps = null;
  renderApps();
  const t = performance.now();
  logEv('apps.scan.start');
  appsScan = api
    .busyApps()
    .catch(() => [])
    .then((apps) => {
      apps.filter((a) => a.kind === 'miner').forEach((a) => state.minersSeen.add(a.name));
      state.busyApps = apps;
      logEv('apps.scan.done', { ms: Math.round(performance.now() - t), apps: apps.map((a) => `${a.name} cpu=${a.cpuPct}% mem=${a.memMB}MB`) });
      renderApps();
    });
  return appsScan;
}

function startSysScan() {
  const t = performance.now();
  logEv('sys.scan.start');
  sysPromise = api
    .systemInfo()
    .then((s) => {
      state.sys = s;
      state.scanSec = (performance.now() - t) / 1000;
      logEv('sys.scan.done', { ms: Math.round(performance.now() - t), psOk: s.psOk, isAdmin: s.isAdmin });
      return s;
    })
    .catch((e) => {
      logEv('sys.scan.error', { message: String(e?.message || e) });
      return null;
    });
  return sysPromise;
}

// Scan at launch so everything is ready by the time the user reaches the start screen.
// Background apps first (quick), then the full hardware scan.
refreshApps();
startSysScan();

// Closing really ends the apps (tray apps like Steam ignore a polite "close"), so warn once.
let closeWarned = false;
async function confirmClose(names) {
  if (closeWarned) return true;
  const ok = await modal('Close these apps?', (body, actions, close) => {
    body.innerHTML = String(html`
      <p>This shuts down <b>${names.join(', ')}</b> right away, including their background helpers.</p>
      <p>⚠️ <b>Anything unsaved in them will be lost</b>: open documents, unsaved game progress, downloads in progress, browser tabs that don’t restore.</p>
      <p class="muted small">Save your stuff first if this is your own PC. On a seller’s PC, ask them first.</p>`);
    actions.innerHTML = '<button class="btn ghost">Cancel</button><button class="btn bad">Close them</button>';
    actions.children[0].onclick = () => close(false);
    actions.children[1].onclick = () => close(true);
  });
  if (ok) closeWarned = true;
  return !!ok;
}

async function closeOne(id, { skipConfirm = false } = {}) {
  const a = state.busyApps?.find((x) => x.id === id);
  if (!a) return false;
  if (!skipConfirm && !(await confirmClose([a.name]))) return false;
  const btn = $(`[data-close="${id}"]`);
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Closing…';
  }
  const res = await api.closeApp(id);
  logEv('apps.close', { app: a.name, ok: res.ok, needsAdmin: !!res.needsAdmin });
  if (res.ok) {
    state.busyApps = state.busyApps.filter((x) => x.id !== id);
    toast(`Closed ${a.name} 🧹`);
  } else {
    a.stuck = true;
    toast(`Couldn’t close ${a.name}: it’s running with admin rights. Restart this app as admin, or close it yourself.`, 5500);
  }
  renderApps();
  return res.ok;
}

async function closeAllApps() {
  const open = (state.busyApps || []).filter((a) => !a.stuck);
  if (!open.length || !(await confirmClose(open.map((a) => a.name)))) return;
  for (const a of open) await closeOne(a.id, { skipConfirm: true });
}

// If apps are still open, offer to close them before cooking.
async function startWithCleanKitchen() {
  if (state.busyApps == null) {
    const btn = $('#start');
    btn.disabled = true;
    btn.textContent = '👀 Checking background apps…';
    await appsScan;
    if (!btn.isConnected) return;
    btn.disabled = false;
    btn.textContent = '🔥 Start cooking';
  }
  const open = state.busyApps || [];
  if (open.length) {
    const choice = await modal('Still stuff running in the background', (body, actions, close) => {
      body.innerHTML = String(html`<p>These are still open and will make the results less accurate:</p><p><b>${open.map((a) => a.name).join(', ')}</b></p><p class="muted small">⚠️ Closing shuts them down right away. Anything unsaved in them is lost.</p>`);
      actions.innerHTML = '<button class="btn ghost">Start anyway</button><button class="btn primary">🧹 Close them &amp; start</button>';
      actions.children[0].onclick = () => close('anyway');
      actions.children[1].onclick = () => {
        closeWarned = true; // this dialog already warned about unsaved work
        close('close');
      };
    });
    if (!choice) return;
    if (choice === 'close') {
      await closeAllApps();
      if (state.busyApps?.length) return toast('Some apps need admin rights to close. Close them yourself, or press Start again to go anyway.', 5500);
    }
  }
  state.bgAtStart = (state.busyApps || []).map((a) => a.name);
  runAll();
}

// ---------------------------------------------------------------- Running
// sub/subFull: what the step does in quick / full mode. deepOnly steps only run in the full inspection.
const STEPS = [
  { id: 'scan', ico: '📋', label: 'Reading the menu', sub: 'Hardware scan', quips: QUIPS.scan },
  { id: 'cpu', ico: '🧂', label: 'Seasoning the CPU', sub: 'Processor speed', quips: QUIPS.cpu },
  { id: 'gpu', ico: '🍳', label: 'Grilling the graphics', sub: '12 s 3D test & FPS', subFull: '30 s 3D test, heat & stutter', quips: QUIPS.gpu },
  { id: 'vram', ico: '🧊', label: 'Checking the freezer', sub: 'Graphics memory errors', quips: QUIPS.vram, deepOnly: true },
  { id: 'hz', ico: '🖥️', label: 'Timing the screen', sub: 'Refresh rate', quips: ['Counting how often the screen blinks…'] },
  { id: 'ram', ico: '🍴', label: 'Poking the RAM', sub: '2 patterns, 1 GB', subFull: '6 patterns, up to 2 GB', quips: QUIPS.ram },
  { id: 'disk', ico: '🥫', label: 'Raiding the pantry', sub: 'Storage speed', subFull: '2 GB sustained write + data check', quips: QUIPS.disk },
  { id: 'stress', ico: '🔥', label: 'The Oven Test', sub: '45 s heat & stability', subFull: '2 min heat & stability', quips: QUIPS.stress },
];

async function runAll() {
  const full = state.mode === 'full';
  const expected = EXPECTED_STEP_SEC[full ? 'full' : 'quick'];
  const steps = STEPS.filter((s) => full || !s.deepOnly);
  state.results = {};
  state.cancelled = false;
  state.running = true;
  const weights = steps.map((s) => Math.max(2, expected[s.id] || 5));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const timing = { steps: [], totalSec: 0, expectedSec: steps.reduce((a, s) => a + (expected[s.id] || 0), 0) };
  const runStart = performance.now();
  logEv('run.start', { mode: state.mode, purposes: [...state.purposes], claims: state.claims, openApps: state.bgAtStart });

  show(html`
    <section class="screen">
      <div class="row">
        <div>
          <div class="eyebrow">Step 2 · Cooking</div>
          <h1 class="title">In the oven…</h1>
        </div>
        <span class="spacer"></span>
        <button class="btn" id="stop">✋ Stop</button>
      </div>
      <div class="progress" style="margin-top:16px"><div id="overall"></div></div>
      <p class="muted small" style="margin-top:8px" id="overall-lbl">Starting…</p>
      <div class="run-layout">
        <ol class="run-list">
          ${steps.map((s) => html`<li class="run-item" data-step="${s.id}"><span class="ico">${s.ico}</span><span><div class="lbl">${s.label}${full && (s.deepOnly || s.subFull) ? html`<span class="tag">DEEP</span>` : ''}</div><div class="sub">${(full && s.subFull) || s.sub}</div></span><span class="state"></span></li>`)}
        </ol>
        <div class="card stage">
          <div class="stage-head"><h2 id="stage-title"></h2><span class="muted small" id="stage-meta"></span></div>
          <p class="quip" id="quip"></p>
          <div class="progress"><div id="stage-bar"></div></div>
          <div class="stage-visual" id="visual"></div>
        </div>
      </div>
    </section>`, 'cook');

  $('#stop').onclick = async () => {
    state.cancelled = true;
    await api.cancel();
  };

  await api.startRun();
  let doneW = 0;
  let quipTimer;
  const setOverall = (stepFrac, i) => {
    const pct = ((doneW + weights[i] * Math.min(1, stepFrac)) / totalW) * 100;
    $('#overall').style.width = `${pct}%`;
    // Scale the estimate by how fast this PC has been so far compared to a normal one.
    const doneExp = timing.steps.reduce((a, x) => a + (x.expected || 0), 0);
    const doneAct = timing.steps.reduce((a, x) => a + x.sec, 0);
    const pace = doneExp > 5 ? Math.max(1, doneAct / doneExp) : 1;
    const secsLeft = Math.max(0, Math.round((totalW - doneW - weights[i] * stepFrac) * pace));
    $('#overall-lbl').textContent = `${Math.round(pct)}% cooked · about ${secsLeft > 90 ? `${Math.round(secsLeft / 60)} minutes` : `${secsLeft} seconds`} left`;
  };

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (state.cancelled) break;
    const li = $(`[data-step="${step.id}"]`);
    li.classList.add('active');
    $('#stage-title').textContent = `${step.ico} ${step.label}`;
    $('#stage-meta').textContent = (full && step.subFull) || step.sub;
    $('#stage-bar').style.width = '0%';
    const quip = $('#quip');
    quip.textContent = step.quips[0];
    const stepStart = performance.now();
    const exp = expected[step.id] || 5;
    clearInterval(quipTimer);
    quipTimer = setInterval(() => {
      quip.style.opacity = '0';
      setTimeout(() => {
        // Way slower than a normal PC? Say so: that's a finding in itself.
        const slow = (performance.now() - stepStart) / 1000 > exp * 2 + 5;
        quip.textContent = slow ? pick(QUIPS.slow) : pick(step.quips);
        quip.classList.toggle('slow-note', slow);
        quip.style.opacity = '1';
      }, 300);
    }, 4000);
    const progress = (f) => {
      $('#stage-bar').style.width = `${Math.min(100, f * 100)}%`;
      setOverall(f, i);
    };
    progress(0);
    logEv(`step.${step.id}.start`);
    try {
      await STEP_RUNNERS[step.id]({ full, progress, visual: $('#visual') });
    } catch (e) {
      console.error(e);
      logEv(`step.${step.id}.error`, { message: String(e?.message || e), stack: String(e?.stack || '') });
      toast(`${step.label} hit a snag. Skipping it.`);
    }
    const sec = (performance.now() - stepStart) / 1000;
    timing.steps.push({ id: step.id, label: step.label, sec, expected: expected[step.id] || null });
    logEv(`step.${step.id}.done`, { sec: Math.round(sec * 10) / 10, expectedSec: expected[step.id] || null, cancelled: state.cancelled, result: summarize(step.id) });
    li.classList.remove('active');
    li.classList.add('done');
    $('.state', li).textContent = state.cancelled ? '' : sec > exp * 2 + 5 ? `🐌 ${Math.round(sec)}s` : '✓ Done';
    doneW += weights[i];
  }
  clearInterval(quipTimer);
  state.running = false;
  await api.endRun();
  timing.totalSec = (performance.now() - runStart) / 1000;
  timing.scanSec = state.scanSec ?? null;
  state.results.timing = timing;
  logEv('run.end', { totalSec: Math.round(timing.totalSec), expectedSec: timing.expectedSec, cancelled: state.cancelled });

  if (state.cancelled) {
    toast('Cooking stopped. Nothing was harmed.');
    return showMode();
  }
  showTaste();
}

// Short, log-friendly version of a step's result (big arrays left out; they're in the raw results).
function summarize(id) {
  const r = state.results;
  const strip = (o) => (o ? Object.fromEntries(Object.entries(o).filter(([, v]) => !Array.isArray(v))) : null);
  if (id === 'scan') return state.sys ? { cpu: state.sys.cpu.name, gpus: state.sys.gpus.map((g) => g.name), ramGB: state.sys.ram.installedGB } : null;
  if (id === 'hz') return { measuredHz: r.measuredHz };
  if (id === 'gpu') return { ...strip(r.gpu), gpuTemp: r.gpuTemp ?? null };
  return strip(r[id === 'vram' ? 'vram' : id]);
}

const bigStat = (num, lbl) => html`<div class="big-stat"><div class="num">${num}</div><div class="lbl">${lbl}</div></div>`;

const STEP_RUNNERS = {
  async scan({ progress, visual }) {
    mount(visual, bigStat('🔎', 'Looking under the hood…'));
    let p = 0;
    const t = setInterval(() => progress((p = Math.min(0.95, p + 0.04))), 400);
    const [sys] = await Promise.all([sysPromise, sleep(1500)]);
    clearInterval(t);
    if (!sys) {
      await startSysScan();
      await sysPromise;
    }
    const s = state.sys;
    progress(1);
    mount(visual, html`
      <div style="padding:24px;width:100%">
        <table class="kv" style="font-size:15px">
          <tr><td>PC</td><td>${s.system.maker} ${s.system.model}</td></tr>
          <tr><td>Processor</td><td>${s.cpu.name}</td></tr>
          <tr><td>Graphics</td><td>${s.gpus.map((g) => g.name).join(' + ') || 'None'}</td></tr>
          <tr><td>RAM</td><td>${Math.round(s.ram.installedGB)} GB ${s.ram.type}</td></tr>
          <tr><td>Storage</td><td>${s.disks.filter((d) => !d.usb).map((d) => `${fmt.gb(d.sizeGB)} ${d.kind}`).join(' + ')}</td></tr>
          <tr><td>Windows</td><td>${s.windows.name}</td></tr>
        </table>
      </div>`);
    await sleep(1200);
  },

  async cpu({ progress, visual }) {
    mount(visual, bigStat('…', 'Single-core test'));
    const off = api.onProgress((p) => {
      if (p.test !== 'cpu') return;
      if (p.phase === 'multi') mount(visual, bigStat('…', 'All cores at once'));
    });
    const start = performance.now();
    const t = setInterval(() => progress((performance.now() - start) / 10800), 200);
    const r = await api.cpuBench();
    clearInterval(t);
    off();
    if (!r) return;
    state.results.cpu = r;
    progress(1);
    mount(visual, html`<div class="row" style="gap:60px">${bigStat(fmt.num(r.single), 'Single-core score')}${bigStat(fmt.num(r.multi), `All ${r.threads} threads`)}</div>`);
    await sleep(900);
  },

  async gpu({ full, progress, visual }) {
    mount(visual, html`<canvas class="gpu"></canvas><div class="hud"><span class="pill" id="fps">Warming up the pan…</span><span class="pill" id="res-pill">1920×1080 · egg-frying benchmark</span></div>`);
    const seconds = full ? 30 : 12;
    const r = await runGpuBench($('canvas', visual), {
      seconds,
      isCancelled: () => state.cancelled,
      onUpdate: (u) => {
        $('#fps').textContent = `${Math.round(u.fps)} FPS`;
        if (u.reduced) $('#res-pill').textContent = '960×540 (weak GPU, scaled to 1080p) · egg-frying benchmark';
        progress(u.elapsed / u.total);
      },
    });
    if (!r) return;
    state.results.gpu = r;
    const temps = await api.gpuTemps();
    if (temps.length) state.results.gpuTemp = Math.max(...temps.map((t) => t.tempC));
    progress(1);
    if (r.error) mount(visual, bigStat('😬', r.error));
    else mount(visual, html`<div class="row" style="gap:60px">${bigStat(r.avgFps, 'Average FPS')}${bigStat(r.lowFps, '1% low FPS')}${state.results.gpuTemp != null ? bigStat(`${state.results.gpuTemp}°`, 'GPU temperature') : ''}</div>`);
    await sleep(900);
  },

  async vram({ progress, visual }) {
    const gpu = state.sys?.gpus.find((g) => g.discrete);
    if (!gpu) {
      mount(visual, bigStat('🤷', 'Built-in graphics use normal RAM, which the RAM test covers'));
      state.results.vram = null;
      await sleep(1200);
      return;
    }
    // Fill about half the card's memory (max 2 GB) so the test is thorough but safe.
    const mb = Math.min(2048, Math.max(256, Math.round(((gpu.vramGB || 2) * 1024 * 0.5) / 16) * 16));
    mount(visual, bigStat('0%', `Filling ${fmt.mb(mb)} of video memory and checking it`));
    const r = await runVramTest({
      mb,
      isCancelled: () => state.cancelled,
      onProgress: (p) => {
        progress(p);
        const n = $('.num', visual);
        if (n) n.textContent = `${Math.round(p * 100)}%`;
      },
    });
    if (!r) return;
    state.results.vram = r;
    progress(1);
    mount(visual, r.error && !r.testedMB ? bigStat('😬', r.error) : bigStat(r.errors ? `${fmt.num(r.errors)} ❌` : r.errors === 0 ? '0 errors ✅' : '⚠️', `${fmt.mb(r.testedMB)} of video memory checked`));
    await sleep(900);
  },

  async hz({ progress, visual }) {
    mount(visual, bigStat('…', 'Hz'));
    progress(0.3);
    const hz = await measureRefreshRate(2000);
    // Under 20 Hz means Windows was throttling a hidden/covered window, not a real screen rate.
    state.results.measuredHz = hz >= 20 ? hz : null;
    progress(1);
    mount(visual, hz >= 20 ? bigStat(`${hz} Hz`, 'Measured on the screen this window is on') : bigStat('🤷', 'Couldn’t measure (window was hidden). Using what Windows reports.'));
    await sleep(700);
  },

  async ram({ full, progress, visual }) {
    mount(visual, bigStat('0%', 'Writing patterns and checking them'));
    const off = api.onProgress((p) => {
      if (p.test !== 'ram') return;
      progress(p.pct);
      const n = $('.num', visual);
      if (n) n.textContent = `${Math.round(p.pct * 100)}%`;
    });
    const r = await api.ramTest(!full);
    off();
    if (!r) return;
    state.results.ram = r;
    progress(1);
    mount(visual, r.skipped ? bigStat('🤷', 'Not enough free memory to test safely') : bigStat(r.errors ? `${r.errors} ❌` : '0 errors ✅', `${fmt.mb(r.mb)} of RAM checked`));
    await sleep(900);
  },

  async disk({ full, progress, visual }) {
    mount(visual, bigStat('…', 'Writing a test file'));
    const off = api.onProgress((p) => p.test === 'disk' && progress(p.pct));
    const r = await api.diskTest(!full, !!state.sys?.isAdmin);
    off();
    if (!r) return;
    state.results.disk = r;
    progress(1);
    mount(visual, r.error ? bigStat('😬', `Couldn’t test the drive (${r.error})`) : html`<div class="row" style="gap:60px">${bigStat(`${fmt.num(r.writeMBs)}`, 'MB/s write')}${r.readMBs ? bigStat(fmt.num(r.readMBs), 'MB/s read') : ''}${bigStat(fmt.num(r.syncIops), 'small saves / sec')}</div>`);
    await sleep(900);
  },

  async stress({ full, progress, visual }) {
    const seconds = full ? 120 : 45;
    mount(visual, html`
      <div class="stress-grid">
        <div class="stat-row">
          <div class="stat"><div class="k">Time left</div><div class="v" id="s-left">${seconds}s</div></div>
          <div class="stat"><div class="k">CPU speed vs base</div><div class="v" id="s-perf">—</div></div>
          <div class="stat"><div class="k">CPU temperature</div><div class="v" id="s-temp">—</div></div>
          <div class="stat"><div class="k">Math errors</div><div class="v" id="s-err">0</div></div>
        </div>
        <svg class="chart" viewBox="0 0 600 200" preserveAspectRatio="none">
          <defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7a1a" stop-opacity=".45"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></linearGradient></defs>
          <path id="area" fill="url(#fill)" d=""/><polyline id="line" fill="none" stroke="#ff9a3c" stroke-width="3" points="" vector-effect="non-scaling-stroke"/>
        </svg>
      </div>`);
    const series = [];
    const off = api.onStressSample((s) => {
      series.push(s.throughput);
      progress(s.elapsed / s.total);
      $('#s-left').textContent = `${Math.max(0, s.total - s.elapsed)}s`;
      if (s.perfPct != null) {
        const el = $('#s-perf');
        el.textContent = `${s.perfPct}%`;
        el.style.color = s.perfPct < 80 ? 'var(--bad)' : s.perfPct < 97 ? 'var(--warn)' : 'var(--fresh)';
      }
      if (s.tempC != null) $('#s-temp').textContent = `${Math.round(s.tempC)}°C`;
      $('#s-err').textContent = String(s.errors);
      if (s.errors) $('#s-err').style.color = 'var(--bad)';
      const max = Math.max(...series) * 1.15 || 1;
      const pts = series.map((v, i) => `${(i / Math.max(1, s.total - 1)) * 600},${200 - (v / max) * 190}`);
      $('#line').setAttribute('points', pts.join(' '));
      $('#area').setAttribute('d', pts.length ? `M0,200 L${pts.join(' L')} L${((series.length - 1) / Math.max(1, s.total - 1)) * 600},200 Z` : '');
    });
    const r = await api.stressTest(seconds, !!state.sys?.isAdmin);
    off();
    if (!r) return;
    state.results.stress = r;
    progress(1);
  },
};

// ---------------------------------------------------------------- Taste test (hands-on)
function showTaste() {
  const full = state.mode === 'full';
  if (!state.sniff) state.sniff = sniffItems(state.sys.system.isLaptop);
  const resultLabel = { pass: '✓ Works', fail: '✗ Problem', skip: 'Skipped' };

  show(html`
    <section class="screen">
      <div class="eyebrow">Step 3 · Taste test</div>
      <h1 class="title">${full ? 'Now the hands-on part' : 'Want to taste-test it yourself?'}</h1>
      <p class="subtitle">${full
        ? 'Software can’t feel a sticky key or see a dead pixel. These take about 30 seconds each. Skip anything that doesn’t apply.'
        : 'The automatic tests are done. These quick hands-on checks catch the stuff software can’t see. Totally optional.'}</p>

      <div class="grid cols-3 section">
        ${HANDS_ON.filter((t) => !t.laptopOnly || state.sys.system.isLaptop).map((t) => html`
          <div class="card test-card">
            <div class="top"><span class="emoji">${t.emoji}</span><span class="name">${t.name}</span>
              <span class="result ${state.handsOn[t.id]?.result || ''}">${resultLabel[state.handsOn[t.id]?.result] || 'Not done'}</span></div>
            <p>${t.desc}</p>
            <button class="btn sm" data-test="${t.id}">${state.handsOn[t.id] ? 'Redo' : 'Start'}</button>
          </div>`)}
      </div>

      <div class="section">
        <h2 class="section-title">👃 The sniff test <span class="muted small" style="font-weight:500">Use your eyes, ears and nose</span></h2>
        <div class="check-list">
          ${state.sniff.map((it) => html`
            <div class="check-row" data-sniff="${it.id}">
              <div><div class="q">${it.q}</div><div class="h">${it.h}</div></div>
              <div class="seg">
                <button data-a="good" class="${it.answer === 'good' ? 'sel-good' : ''}">Yes 👍</button>
                <button data-a="bad" class="${it.answer === 'bad' ? 'sel-bad' : ''}">No 👎</button>
                <button data-a="skip" class="${it.answer === 'skip' ? 'sel-skip' : ''}">Not sure</button>
              </div>
            </div>`)}
        </div>
      </div>

      <div class="footer-bar">
        <span class="spacer"></span>
        <button class="btn primary big" id="verdict">🍽️ ${full ? 'Serve the verdict' : Object.keys(state.handsOn).length || state.sniff.some((i) => i.answer) ? 'Serve the verdict' : 'Skip to the verdict'}</button>
      </div>
    </section>`, 'taste');

  $$('[data-test]').forEach((b) => {
    b.onclick = async () => {
      const test = HANDS_ON.find((t) => t.id === b.dataset.test);
      const res = await test.run();
      if (res) state.handsOn[test.id] = res;
      logEv(`handsOn.${test.id}`, res || { result: 'closed' });
      const y = app.scrollTop;
      showTaste();
      app.scrollTop = y;
    };
  });
  $$('[data-sniff]').forEach((row) => {
    const item = state.sniff.find((i) => i.id === row.dataset.sniff);
    $$('button', row).forEach((b) => {
      b.onclick = () => {
        item.answer = b.dataset.a;
        $$('button', row).forEach((x) => (x.className = x === b ? `sel-${b.dataset.a}` : ''));
      };
    });
  });
  $('#verdict').onclick = showVerdict;
}

// ---------------------------------------------------------------- Verdict
function showVerdict() {
  const input = {
    sys: state.sys,
    ...state.results,
    handsOn: state.handsOn,
    sniff: state.sniff,
    claims: state.claims,
    purposes: [...state.purposes],
    mode: state.mode,
    bgAtStart: state.bgAtStart,
    miners: [...state.minersSeen],
  };
  const a = analyze(input);
  logEv('verdict', { overall: a.score, condition: a.condition, power: a.power, headline: a.headline });
  show(renderResults(a, input), 'verdict');
  animateResults(app, a.score);

  const slug = (state.sys.system.model || 'pc').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  $('#save-report').onclick = async () => {
    const path = await api.saveReport(buildReport(a, input), `is-it-cooked-${slug}.html`);
    logEv('export.report', { saved: !!path });
    if (path) toast('Report saved and opened. Show it to the seller 😏');
  };
  $('#save-analytics').onclick = async () => {
    logEv('export.analytics');
    const text = JSON.stringify(await buildAnalytics(a, input), null, 2);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const path = await api.saveAnalytics(text, `is-it-cooked-analytics-${slug}-${stamp}.json`);
    if (path) toast('Analytics log saved. Feed it to a nerd (or an AI) 🤓');
  };
  $('#again').onclick = () => {
    state.handsOn = {};
    state.sniff = null;
    refreshApps();
    startSysScan();
    showPick();
  };
  $$('[data-settings]').forEach((b) => (b.onclick = () => api.openSettings(b.dataset.settings)));
}

// ---------------------------------------------------------------- Analytics export
// Everything we know about the run, for a human expert or an AI to dig through. Not pretty on purpose.
async function buildAnalytics(a, input) {
  const s = (ms) => (ms / 1000).toFixed(3).padStart(8);
  const timeline = LOG.map((e, i) => {
    const gap = i ? e.t - LOG[i - 1].t : 0;
    return `[+${s(e.t)}s] (+${s(gap)}s) ${e.ev}${e.data !== undefined ? ` ${JSON.stringify(e.data)}` : ''}`;
  });
  const results = { ...state.results };
  delete results.timing;
  return {
    format: 'is-it-cooked-analytics/1',
    generatedAt: new Date().toISOString(),
    app: await appInfo,
    session: { mode: input.mode, purposes: input.purposes, listingClaims: input.claims, sessionSec: Math.round((performance.now() - T0) / 1000) },
    verdict: {
      overall: a.score,
      condition: a.condition,
      power: a.power,
      powerTier: a.powerTier?.label ?? null,
      doneness: a.doneness.label,
      headline: a.headline,
      scoring: 'overall = 0.55 × condition + 0.45 × power. condition = 100 − finding penalties (capped by critical findings). power = weighted log-scale of CPU multi (35%), CPU single (20%), GPU tier (25%), RAM (10%), boot drive type (10%).',
    },
    metrics: a.m,
    purposes: a.purposes,
    findings: a.findings.map(({ sev, area, title, detail, penalty, cap, cost }) => ({ sev, area, title, detail, penalty, cap, cost })),
    timing: state.results.timing || null,
    timeline,
    system: state.sys,
    results,
    handsOn: state.handsOn,
    sniffTest: (state.sniff || []).map((i) => ({ id: i.id, question: i.q, answer: i.answer })),
    backgroundApps: { atStart: state.bgAtStart, lastScan: state.busyApps, minersSeen: [...state.minersSeen] },
    rawEvents: LOG,
  };
}

showWelcome();
