// "The numbers": detailed statistics for every test, with charts and comparisons to known PCs.
import { html, raw, fmt } from './ui.js';
import { fmtDuration } from './analyze.js';

// Reference points on the same scales the app measures (CPU ≈ Cinebench R23 points,
// GPU = tier where RTX 4090 = 100, drive = sustained write MB/s).
const REFS = {
  cpuSingle: [['2014 office laptop · i5-4310M', 800], ['2020 gaming laptop · i5-10300H', 1150], ['2022 budget laptop · i3-1215U', 1450], ['2023 mid desktop · Ryzen 5 7600', 1950], ['High-end desktop · i9-14900K', 2250]],
  cpuMulti: [['2014 office laptop · i5-4310M', 1900], ['2022 budget laptop · i3-1215U', 5000], ['2020 gaming laptop · i5-10300H', 5500], ['2023 mid desktop · Ryzen 5 7600', 14500], ['High-end desktop · i9-14900K', 38000]],
  gpu: [['Intel HD 4600 (2014 laptop)', 1], ['Intel Iris Xe (2021 laptop)', 3.5], ['GTX 1650 laptop', 8], ['RTX 3060', 28], ['RTX 4070', 50], ['RTX 4090', 100]],
  disk: [['Old hard drive', 100], ['SATA SSD', 450], ['NVMe SSD (PCIe 3)', 1800], ['NVMe SSD (PCIe 4)', 4500]],
};

// 512 → "512 MB", 2048 → "2 GB", 1446 → "1.4 GB"
const mbLabel = fmt.mb;

function compareCard(title, unit, you, refs) {
  if (you == null || you <= 0) return '';
  const rows = [...refs.map(([label, v]) => ({ label, v })), { label: 'This PC', v: you, you: true }].sort((a, b) => a.v - b.v);
  const max = Math.max(...rows.map((r) => r.v));
  const min = Math.min(...rows.map((r) => r.v));
  // Log scale so a potato and a 4090 both stay readable.
  const width = (v) => 8 + (92 * (Math.log(v) - Math.log(min * 0.8))) / (Math.log(max) - Math.log(min * 0.8));
  const beaten = refs.filter(([, v]) => you > v).length;
  return html`
    <div class="card cmp">
      <div class="cmp-title">${title}</div>
      ${rows.map((r) => html`
        <div class="cmp-row ${r.you ? 'you' : ''}">
          <span class="cmp-label">${r.label}</span>
          <span class="cmp-track"><span class="cmp-bar" style="width:${width(r.v).toFixed(1)}%"></span></span>
          <span class="cmp-val">${fmt.num(r.v)}${unit}</span>
        </div>`)}
      <p class="faint small">${beaten === 0 ? 'Slower than every reference PC here.' : beaten === refs.length ? 'Faster than every reference PC here. 🔥' : `Faster than ${beaten} of the ${refs.length} reference PCs.`}</p>
    </div>`;
}

// Small line chart with min / avg / max labels.
function lineChart(series, { unit = '', color = '#ff9a3c', label = '' } = {}) {
  const s = (series || []).filter((v) => v != null && !Number.isNaN(v));
  if (s.length < 3) return '';
  const W = 600;
  const H = 120;
  const max = Math.max(...s) * 1.1 || 1;
  const pts = s.map((v, i) => `${((i / (s.length - 1)) * W).toFixed(1)},${(H - (v / max) * (H - 6)).toFixed(1)}`);
  const avg = s.reduce((a, b) => a + b, 0) / s.length;
  const r = (v) => fmt.num(v);
  return html`
    <div class="chart-box">
      ${label ? html`<div class="faint small">${label}</div>` : ''}
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="mini-chart">
        <line x1="0" x2="${W}" y1="${(H - (avg / max) * (H - 6)).toFixed(1)}" y2="${(H - (avg / max) * (H - 6)).toFixed(1)}" stroke="#ffffff22" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
        <polyline fill="none" stroke="${color}" stroke-width="2.5" points="${pts.join(' ')}" vector-effect="non-scaling-stroke"/>
      </svg>
      <div class="chart-legend small"><span>min ${r(Math.min(...s))}${unit}</span><span>avg ${r(avg)}${unit}</span><span>max ${r(Math.max(...s))}${unit}</span></div>
    </div>`;
}

function table(title, emoji, rows, chart = '') {
  const shown = rows.filter((r) => r && r[1] != null && r[1] !== '');
  if (!shown.length && !chart) return '';
  return html`
    <div class="card stat-card">
      <div class="stat-card-title">${emoji} ${title}</div>
      <table class="kv">${shown.map(([k, v]) => html`<tr><td>${k}</td><td>${v}</td></tr>`)}</table>
      ${raw(String(chart))}
    </div>`;
}

export function renderStats(a, s) {
  const c = s.cpu;
  const st = s.stress;
  const g = s.gpu;
  const vr = s.vram;
  const r = s.ram;
  const d = s.disk;
  const t = s.timing;
  const m = a.m;
  const pct = (v) => (v == null ? null : `${v}%`);

  const compare = [
    compareCard('CPU, one core', ' pts', c?.single, REFS.cpuSingle),
    compareCard('CPU, all cores', ' pts', c?.multi, REFS.cpuMulti),
    compareCard('Graphics tier', '', m.gpuScore, REFS.gpu),
    compareCard('Drive write speed', ' MB/s', d?.writeMBs, REFS.disk),
  ].join('');

  const tables = [
    table('Processor', '🧠', [
      ['Single-core score', c ? fmt.num(c.single) : null],
      ['Multi-core score', c ? fmt.num(c.multi) : null],
      ['Multi ÷ single', c?.single ? `${(c.multi / c.single).toFixed(1)}× (how well it uses its cores)` : null],
      ['Threads used', c?.threads],
      ['Calculation errors', c ? String(c.errors) : null],
    ]),
    table('The Oven Test', '🔥', st ? [
      ['Duration', `${st.seconds} s at 100% on ${st.threads} threads`],
      ['Speed at the end (vs base clock)', pct(st.perfLateAvg)],
      ['Lowest speed late in the test', pct(st.perfMin)],
      ['Peak speed', pct(st.peakPerf)],
      ['Work done: start → end', st.dropPct ? `−${st.dropPct}%` : 'no drop'],
      ['Max CPU temperature', st.maxTempC != null ? `${Math.round(st.maxTempC)}°C` : 'needs admin'],
      ['Calculation errors', String(st.errors)],
    ] : [], st ? lineChart(st.series, { label: 'Work done per second (drops = heat slowdown)' }) : ''),
    table('Graphics', '🎨', g && !g.error ? [
      ['Average FPS (1080p egg test)', g.avgFps],
      ['1% low FPS', g.lowFps],
      ['Min / max FPS (per second)', g.minFps != null ? `${g.minFps} / ${g.maxFps}` : null],
      ['Frame time avg / median', g.frameMs ? `${g.frameMs.avg} / ${g.frameMs.median} ms` : null],
      ['Frame time 95th / 99th pct', g.frameMs ? `${g.frameMs.p95} / ${g.frameMs.p99} ms` : null],
      ['Stutters (frames 2× slower)', g.frames ? `${g.stutters} of ${fmt.num(g.frames)}` : null],
      ['FPS drop start → end', g.dropPct ? `−${g.dropPct}%` : 'no drop'],
      ['Rendered at', g.reducedRes ? '960×540, converted to 1080p (weak GPU)' : '1920×1080'],
      ['GPU temperature after', s.gpuTemp != null ? `${s.gpuTemp}°C` : null],
    ] : [['Result', g?.error || 'Not run']], g && !g.error ? lineChart(g.series, { label: 'FPS over time', unit: '' , color: '#ffb347' }) : ''),
    vr ? table('Graphics memory', '🧊', vr.error && !vr.testedMB ? [['Result', vr.error]] : [
      ['Tested', mbLabel(vr.testedMB)],
      ['Passes', vr.passes],
      ['Wrong values', vr.errors != null ? fmt.num(vr.errors) : 'test interrupted'],
      ['Time', vr.seconds != null ? `${vr.seconds} s` : null],
    ]) : '',
    table('Memory (RAM)', '🧮', r && !r.skipped ? [
      ['Tested', mbLabel(r.mb)],
      ['Patterns written & checked', r.passes ? String(r.passes) : '2'],
      ['Wrong values', fmt.num(r.errors)],
      ['Installed', `${m.ramGB} GB ${s.sys.ram.type}`],
      ['Sticks', s.sys.ram.sticks.map((x) => `${x.sizeGB} GB @ ${x.runningMHz || '?'} MHz`).join(' + ')],
    ] : [['Result', 'Skipped (not enough free memory)']]),
    table('Storage', '💾', d && !d.error ? [
      ['Test size', mbLabel(d.sizeMB)],
      ['Average write', `${fmt.num(d.writeMBs)} MB/s`],
      ['Slowest / fastest chunk', d.minMBs != null ? `${fmt.num(d.minMBs)} / ${fmt.num(d.maxMBs)} MB/s` : null],
      ['Slowdown on long writes', d.sustainedDropPct != null ? (d.sustainedDropPct ? `−${d.sustainedDropPct}%` : 'none') : null],
      ['Read speed (Windows test)', d.readMBs ? `${fmt.num(d.readMBs)} MB/s` : 'needs admin'],
      ['Data read back correctly', d.verifyErrors != null ? (d.verifyErrors ? `${d.verifyErrors} bad blocks` : 'yes, 100%') : 'full inspection only'],
      ['Small saves per second', fmt.num(d.syncIops)],
      ['Small save time avg / 99th pct', d.latencyAvgMs != null ? `${d.latencyAvgMs} / ${d.latencyP99Ms} ms` : null],
    ] : [['Result', d?.error || 'Not run']], d?.series?.length ? lineChart(d.series, { label: 'Write speed per chunk (MB/s)', unit: '', color: '#5ad38a' }) : ''),
    table('Screen', '🖥️', [
      ['Measured refresh (this window)', s.measuredHz ? `${s.measuredHz} Hz` : null],
      ...s.sys.displays.map((x) => [x.name, `${x.width}×${x.height} @ ${x.hz} Hz (max ${x.maxHz} Hz)`]),
    ]),
    t ? table('Test timing', '⏱️', [
      ...t.steps.map((x) => [x.label, `${fmtDuration(x.sec)}${x.expected ? ` (normal: ~${fmtDuration(x.expected)})` : ''}`]),
      ['Total', `${fmtDuration(t.totalSec)} (normal: ~${fmtDuration(t.expectedSec)})`],
    ]) : '',
  ].join('');

  return html`
    <div class="section">
      <h2 class="section-title">📊 The numbers</h2>
      <p class="muted small" style="margin:-6px 0 14px">How this PC stacks up against well-known machines, plus every measurement we took.</p>
      <div class="grid cols-2">${raw(compare)}</div>
      <div class="grid cols-2" style="margin-top:14px">${raw(tables)}</div>
    </div>`;
}

// Plain rows for the saved report.
export function statsRows(a, s) {
  const c = s.cpu;
  const g = s.gpu;
  const d = s.disk;
  const st = s.stress;
  return [
    ['Power score', a.power != null ? `${a.power} / 100` : '—'],
    ['Condition score', `${a.condition} / 100`],
    ['CPU single / multi', c ? `${c.single} / ${c.multi} pts` : '—'],
    ['Oven test: speed at end', st?.perfLateAvg != null ? `${st.perfLateAvg}% of base clock` : '—'],
    ['Graphics: avg / 1% low FPS', g?.avgFps ? `${g.avgFps} / ${g.lowFps}` : '—'],
    ['Graphics memory errors', s.vram?.testedMB ? `${s.vram.errors ?? '?'} in ${s.vram.testedMB} MB` : '—'],
    ['RAM errors', s.ram && !s.ram.skipped ? `${s.ram.errors} in ${s.ram.mb} MB` : '—'],
    ['Drive write avg / slowest', d?.writeMBs ? `${d.writeMBs} / ${d.minMBs ?? '—'} MB/s` : '—'],
    ['Drive small saves/s', d?.syncIops ?? '—'],
    ['Total test time', s.timing ? fmtDuration(s.timing.totalSec) : '—'],
  ];
}
