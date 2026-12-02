// "The numbers": detailed statistics for every test, with charts and comparisons to known PCs.
import { html, raw, fmt, displayName } from './ui.js';
import { t } from './i18n.js';

// Reference points on the same scales the app measures (CPU ≈ Cinebench R23 points,
// GPU = tier where RTX 4090 = 100, drive = sustained write MB/s). [label key or null, model, value]
const REFS = {
  cpuSingle: [['office2014', 'i5-4310M', 800], ['gaming2020', 'i5-10300H', 1150], ['budget2022', 'i3-1215U', 1450], ['desktop2023', 'Ryzen 5 7600', 1950], ['highEnd', 'i9-14900K', 2250]],
  cpuMulti: [['office2014', 'i5-4310M', 1900], ['budget2022', 'i3-1215U', 5000], ['gaming2020', 'i5-10300H', 5500], ['desktop2023', 'Ryzen 5 7600', 14500], ['highEnd', 'i9-14900K', 38000]],
  gpu: [['laptop2014', 'Intel HD 4600', 1], ['laptop2021', 'Intel Iris Xe', 3.5], ['laptopGpu', 'GTX 1650', 8], [null, 'RTX 3060', 28], [null, 'RTX 4070', 50], [null, 'RTX 4090', 100]],
  disk: [['oldHdd', null, 100], [null, 'SATA SSD', 450], [null, 'NVMe SSD (PCIe 3)', 1800], [null, 'NVMe SSD (PCIe 4)', 4500]],
};

function refLabel([key, model], kind) {
  const word = key ? t(`stats.refs.${key}`) : null;
  if (!word) return model;
  if (!model) return word;
  // CPUs: "2014 office laptop · i5-4310M"; GPUs: "Intel HD 4600 (2014 laptop)".
  return kind === 'gpu' ? `${model} (${word})` : `${word} · ${model}`;
}

function compareCard(title, unit, you, refs, kind) {
  if (you == null || you <= 0) return '';
  const rows = [...refs.map((r) => ({ label: refLabel(r, kind), v: r[2] })), { label: t('stats.thisPc'), v: you, you: true }].sort((a, b) => a.v - b.v);
  const max = Math.max(...rows.map((r) => r.v));
  const min = Math.min(...rows.map((r) => r.v));
  // Log scale so a potato and a 4090 both stay readable.
  const width = (v) => 8 + (92 * (Math.log(v) - Math.log(min * 0.8))) / (Math.log(max) - Math.log(min * 0.8));
  const beaten = refs.filter((r) => you > r[2]).length;
  return html`
    <div class="card cmp">
      <div class="cmp-title">${title}</div>
      ${rows.map((r) => html`
        <div class="cmp-row ${r.you ? 'you' : ''}">
          <span class="cmp-label">${r.label}</span>
          <span class="cmp-track"><span class="cmp-bar" style="width:${width(r.v).toFixed(1)}%"></span></span>
          <span class="cmp-val">${fmt.num(r.v)}${unit}</span>
        </div>`)}
      <p class="faint small">${beaten === 0 ? t('stats.slowerAll') : beaten === refs.length ? t('stats.fasterAll') : t('stats.fasterSome', beaten, refs.length)}</p>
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
      <div class="chart-legend small"><span>${t('stats.min')} ${r(Math.min(...s))}${unit}</span><span>${t('stats.avg')} ${r(avg)}${unit}</span><span>${t('stats.max')} ${r(Math.max(...s))}${unit}</span></div>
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
  const S = (k, ...x) => t(`stats.${k}`, ...x);
  const c = s.cpu;
  const st = s.stress;
  const g = s.gpu;
  const vr = s.vram;
  const r = s.ram;
  const d = s.disk;
  const tm = s.timing;
  const m = a.m;
  const pct = (v) => (v == null ? null : `${v}%`);
  const dec = fmt.dec;

  const compare = [
    compareCard(S('cmpSingle'), S('pts'), c?.single, REFS.cpuSingle, 'cpu'),
    compareCard(S('cmpMulti'), S('pts'), c?.multi, REFS.cpuMulti, 'cpu'),
    compareCard(S('cmpGpu'), '', m.gpuScore, REFS.gpu, 'gpu'),
    compareCard(S('cmpDisk'), ' MB/s', d?.writeMBs, REFS.disk, 'disk'),
  ].join('');

  const tables = [
    table(S('processor'), '🧠', [
      [S('single'), c ? fmt.num(c.single) : null],
      [S('multi'), c ? fmt.num(c.multi) : null],
      [S('ratio'), c?.single ? S('ratioVal', dec(c.multi / c.single)) : null],
      [S('threads'), c?.threads],
      [S('calcErrors'), c ? String(c.errors) : null],
    ]),
    table(S('oven'), '🔥', st ? [
      [S('duration'), S('durationVal', st.seconds, st.threads)],
      [S('speedEnd'), pct(st.perfLateAvg)],
      [S('lowestLate'), pct(st.perfMin)],
      [S('peak'), pct(st.peakPerf)],
      [S('workDrop'), st.dropPct ? `−${st.dropPct}%` : S('noDrop')],
      [S('maxTemp'), st.maxTempC != null ? `${Math.round(st.maxTempC)}°C` : t('common.needsAdmin')],
      [S('calcErrors'), String(st.errors)],
    ] : [], st ? lineChart(st.series, { label: S('ovenChart') }) : ''),
    table(S('graphics'), '🎨', g && !g.error ? [
      [S('avgFps'), dec(g.avgFps)],
      [S('lowFps'), dec(g.lowFps)],
      [S('minMax'), g.minFps != null ? `${dec(g.minFps)} / ${dec(g.maxFps)}` : null],
      [S('frameAvg'), g.frameMs ? `${dec(g.frameMs.avg)} / ${dec(g.frameMs.median)} ms` : null],
      [S('frameP'), g.frameMs ? `${dec(g.frameMs.p95)} / ${dec(g.frameMs.p99)} ms` : null],
      [S('stutters'), g.frames ? S('stuttersVal', g.stutters, fmt.num(g.frames)) : null],
      [S('fpsDrop'), g.dropPct ? `−${g.dropPct}%` : S('noDrop')],
      [S('renderedAt'), g.reducedRes ? S('reduced') : '1920×1080'],
      [S('gpuTempAfter'), s.gpuTemp != null ? `${s.gpuTemp}°C` : null],
    ] : [[S('result'), g?.error ? t(`gpuErr.${g.error}`) : S('notRun')]], g && !g.error ? lineChart(g.series, { label: S('fpsChart'), color: '#ffb347' }) : ''),
    vr ? table(S('vram'), '🧊', vr.error && !vr.testedMB ? [[S('result'), t(`gpuErr.${vr.error}`)]] : [
      [S('tested'), fmt.mb(vr.testedMB)],
      [S('passes'), vr.passes],
      [S('wrong'), vr.errors != null ? fmt.num(vr.errors) : S('interrupted')],
      [S('time'), vr.seconds != null ? `${dec(vr.seconds)} s` : null],
    ]) : '',
    table(S('ram'), '🧮', r && !r.skipped ? [
      [S('tested'), fmt.mb(r.mb)],
      [S('patterns'), r.passes ? String(r.passes) : '2'],
      [S('wrong'), fmt.num(r.errors)],
      [S('installed'), `${m.ramGB} GB ${s.sys.ram.type}`],
      [S('sticks'), s.sys.ram.sticks.map((x) => `${x.sizeGB} GB @ ${x.runningMHz || '?'} MHz`).join(' + ')],
    ] : [[S('result'), S('ramSkipped')]]),
    table(S('storage'), '💾', d && !d.error ? [
      [S('testSize'), fmt.mb(d.sizeMB)],
      [S('avgWrite'), `${fmt.num(d.writeMBs)} MB/s`],
      [S('slowFast'), d.minMBs != null ? `${fmt.num(d.minMBs)} / ${fmt.num(d.maxMBs)} MB/s` : null],
      [S('longSlow'), d.sustainedDropPct != null ? (d.sustainedDropPct ? `−${d.sustainedDropPct}%` : S('none')) : null],
      [S('readSpeed'), d.readMBs ? `${fmt.num(d.readMBs)} MB/s` : t('common.needsAdmin')],
      [S('readBack'), d.verifyErrors != null ? (d.verifyErrors ? S('badBlocks', d.verifyErrors) : S('yes100')) : S('fullOnly')],
      [S('smallSaves'), fmt.num(d.syncIops)],
      [S('saveTime'), d.latencyAvgMs != null ? `${dec(d.latencyAvgMs, 2)} / ${dec(d.latencyP99Ms, 2)} ms` : null],
    ] : [[S('result'), d?.error || S('notRun')]], d?.series?.length ? lineChart(d.series, { label: S('diskChart'), color: '#5ad38a' }) : ''),
    table(S('screen'), '🖥️', [
      [S('measured'), s.measuredHz ? `${s.measuredHz} Hz` : null],
      ...s.sys.displays.map((x) => [displayName(x), S('displayVal', x.width, x.height, x.hz, x.maxHz)]),
    ]),
    tm ? table(S('timing'), '⏱️', [
      ...tm.steps.map((x) => [t(`step.${x.id}.label`), `${fmt.duration(x.sec)}${x.expected ? S('normal', fmt.duration(x.expected)) : ''}`]),
      [S('total'), `${fmt.duration(tm.totalSec)}${S('normal', fmt.duration(tm.expectedSec))}`],
    ]) : '',
  ].join('');

  return html`
    <div class="section">
      <h2 class="section-title">${S('title')}</h2>
      <p class="muted small" style="margin:-6px 0 14px">${S('sub')}</p>
      <div class="grid cols-2">${raw(compare)}</div>
      <div class="grid cols-2" style="margin-top:14px">${raw(tables)}</div>
    </div>`;
}

// Plain rows for the saved report.
export function statsRows(a, s) {
  const R = (k, ...x) => t(`report.rows.${k}`, ...x);
  const c = s.cpu;
  const g = s.gpu;
  const d = s.disk;
  const st = s.stress;
  return [
    [R('power'), a.power != null ? `${a.power} / 100` : '—'],
    [R('condition'), `${a.condition} / 100`],
    [R('cpu'), c ? `${fmt.num(c.single)} / ${fmt.num(c.multi)}` : '—'],
    [R('oven'), st?.perfLateAvg != null ? R('ovenVal', st.perfLateAvg) : '—'],
    [R('gpu'), g?.avgFps ? `${fmt.dec(g.avgFps)} / ${fmt.dec(g.lowFps)}` : '—'],
    [R('vram'), s.vram?.testedMB ? R('inMb', s.vram.errors ?? '?', s.vram.testedMB) : '—'],
    [R('ram'), s.ram && !s.ram.skipped ? R('inMb', s.ram.errors, s.ram.mb) : '—'],
    [R('disk'), d?.writeMBs ? `${fmt.num(d.writeMBs)} / ${d.minMBs != null ? fmt.num(d.minMBs) : '—'} MB/s` : '—'],
    [R('iops'), d?.syncIops != null ? fmt.num(d.syncIops) : '—'],
    [R('time'), s.timing ? fmt.duration(s.timing.totalSec) : '—'],
  ];
}
