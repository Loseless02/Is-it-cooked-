// Turns raw test results into plain-language findings, the scores and per-component summaries.
// All wording comes from i18n (findings.*, comp.*, questions.*).
import { effectiveGpuScore } from './gpuTiers.js';
import { evaluatePurpose } from './profiles.js';
import { DONENESS, POWER, OLD_VERDICT } from './copy.js';
import { fmt, diskKind, displayName } from './ui.js';
import { t } from './i18n.js';

// Our WebGL egg scene: roughly this many FPS at 1080p per GPU-tier point.
// Calibrated on a laptop GTX 1650 (tier ~8).
const GPU_FPS_PER_POINT = 3.4;

// How long a normal modern PC takes for each step (seconds), used to spot a PC that struggles
// just running the test. Measured on a 2020 mid-range gaming laptop.
export const EXPECTED_STEP_SEC = {
  quick: { scan: 12, cpu: 12, gpu: 15, vram: 0, hz: 3, ram: 6, disk: 6, stress: 48 },
  full: { scan: 12, cpu: 12, gpu: 33, vram: 25, hz: 3, ram: 12, disk: 40, stress: 123 },
};

// Log-scale 0–100 between a "bottom" and "top" value.
const logScore = (v, lo, hi) => (v == null || v <= 0 ? null : Math.max(0, Math.min(100, ((Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * 100)));

// Power: how capable the hardware is today, independent of its condition.
// 100 ≈ current high-end desktop, 50 ≈ mid-range gaming laptop from 2020, under 20 ≈ potato.
export function computePower(m) {
  const parts = [
    [logScore(m.cpuMulti, 1500, 25000), 0.35],
    [logScore(m.cpuSingle, 400, 2200), 0.2],
    [(Math.log(1 + (m.gpuScore || 0)) / Math.log(101)) * 100, 0.25],
    [m.ramGB >= 32 ? 100 : m.ramGB >= 16 ? 75 : m.ramGB >= 8 ? 40 : m.ramGB >= 4 ? 10 : 0, 0.1],
    [m.bootKind === 'nvme' ? 100 : m.bootKind === 'ssd' ? 75 : m.bootKind === 'hdd' ? 15 : null, 0.1],
  ].filter(([v]) => v != null);
  const w = parts.reduce((a, [, wt]) => a + wt, 0);
  return w ? Math.round(parts.reduce((a, [v, wt]) => a + v * wt, 0) / w) : null;
}

export function buildMetrics(s) {
  const sys = s.sys;
  const gpu = sys.gpus[0] || null;
  const isLaptop = sys.system.isLaptop;
  const internal = sys.disks.filter((d) => !d.usb);
  const boot = internal.find((d) => d.isBoot) || internal[0];
  const bootKind = !boot ? null : /nvme/i.test(boot.kind) ? 'nvme' : /ssd/i.test(boot.kind) ? 'ssd' : /hdd|hard/i.test(boot.kind) ? 'hdd' : null;
  const displays = sys.displays;
  const bestDisplay = displays.length ? displays.reduce((a, d) => (d.nativeWidth * d.nativeHeight > a.nativeWidth * a.nativeHeight ? d : a)) : null;
  const gpuName = gpu?.name || null;
  const hasIgpuIntel = /intel/i.test(sys.cpu.vendor || sys.cpu.name) && !/\d{4,5}K?F\b/i.test(sys.cpu.name);
  const hwEncoder = sys.gpus.some((g) => /gtx|rtx|quadro/i.test(g.name)) ? 'nvenc'
    : sys.gpus.some((g) => /radeon/i.test(g.name)) ? 'amf'
    : hasIgpuIntel || sys.gpus.some((g) => /intel/i.test(g.name)) ? 'qsv' : null;
  return {
    cpuSingle: s.cpu?.single ?? null,
    cpuMulti: s.cpu?.multi ?? null,
    threads: sys.cpu.threads,
    ramGB: Math.round(sys.ram.installedGB || sys.ram.totalGB),
    gpu,
    gpuName,
    gpuScore: effectiveGpuScore(gpu, isLaptop),
    gpuVendor: /nvidia|geforce|rtx|gtx/i.test(gpuName || '') ? 'nvidia' : /radeon|amd/i.test(gpuName || '') && gpu?.discrete ? 'amd' : gpu?.discrete ? 'other' : 'integrated',
    vramGB: gpu?.discrete ? gpu.vramGB : 0,
    bootKind,
    boot,
    storageGB: internal.reduce((a, d) => a + d.sizeGB, 0),
    maxHz: displays.length ? Math.max(...displays.map((d) => d.maxHz || d.hz || 60)) : null,
    bestDisplay: bestDisplay ? { w: bestDisplay.nativeWidth, h: bestDisplay.nativeHeight } : null,
    isLaptop,
    batteryHealth: sys.battery.has ? sys.battery.healthPct : null,
    wifi: sys.network.wifi,
    online: sys.network.online,
    hwEncoder,
  };
}

// ---------- listing ("what the seller claimed") ----------
function parseGB(str) {
  const m = String(str || '').toLowerCase().replace(',', '.').match(/([\d.]+)\s*(tb|t|gb|g)?/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!n) return null;
  return m[2] && m[2].startsWith('t') ? n * 1000 : n;
}
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function listingFindings(claims, s, m) {
  const out = [];
  if (!claims) return out;
  const L = (k, ...a) => t(`findings.listing.${k}`, ...a);
  const bad = (area, claimed, actual) => {
    const what = L(`what.${area}`);
    out.push({ sev: 'critical', area, penalty: 20, title: L('title', what, claimed, actual), detail: L('detail'), ask: L('ask', what, claimed, actual), cost: 'none' });
  };
  const good = (area) => out.push({ sev: 'good', area, penalty: 0, title: L('match', L(`whatCap.${area}`)) });

  if (claims.cpu?.trim()) {
    const tokens = claims.cpu.toLowerCase().match(/\d{3,5}[a-z]{0,3}/g) || [];
    const have = squash(s.sys.cpu.name);
    if (tokens.length && !tokens.every((x) => have.includes(x))) bad('cpu', claims.cpu.trim(), s.sys.cpu.name);
    else if (tokens.length) good('cpu');
  }
  if (claims.gpu?.trim()) {
    const c = claims.gpu.toLowerCase();
    const num = c.match(/\d{3,4}/)?.[0];
    const names = s.sys.gpus.map((g) => g.name.toLowerCase());
    const match = names.some((n) => (!num || n.includes(num)) && (!/\bti\b/.test(c) || /\bti\b/.test(n)) && (!/super/.test(c) || /super/.test(n)) && (!/\bxtx\b/.test(c) || /xtx/.test(n)) && (!/\bxt\b/.test(c) || /\bxtx?\b/.test(n)));
    if (num && !match) bad('gpu', claims.gpu.trim(), (s.sys.gpus.some((g) => g.discrete) ? s.sys.gpus.filter((g) => g.discrete) : s.sys.gpus).map((g) => g.name).join(' + ') || L('noGpu'));
    else if (num) good('gpu');
  }
  if (claims.ram?.trim()) {
    const c = parseGB(claims.ram);
    if (c && m.ramGB < c - 1) bad('ram', `${c} GB`, `${m.ramGB} GB`);
    else if (c) good('ram');
  }
  if (claims.storage?.trim()) {
    const c = parseGB(claims.storage);
    if (c && m.storageGB < c * 0.88) bad('storage', fmt.gb(c), fmt.gb(m.storageGB));
    else if (c) good('storage');
  }
  return out;
}

// ---------- findings ----------
export function analyze(s) {
  const m = buildMetrics(s);
  const sys = s.sys;
  const F = [];
  const add = (f) => F.push({ penalty: 0, ...f });
  const T = (k, ...a) => t(`findings.${k}`, ...a);

  if (sys.system.virtual) add({ sev: 'info', area: 'system', title: T('vm.title'), detail: T('vm.detail') });
  if (!sys.isAdmin) add({ sev: 'info', area: 'app', title: T('noAdmin.title'), detail: T('noAdmin.detail') });

  // ---- CPU stability
  const mathErrors = (s.cpu?.errors || 0) + (s.stress?.errors || 0);
  if (mathErrors > 0) {
    add({ sev: 'critical', area: 'cpu', penalty: 40, cap: 35, title: T('mathErr.title'), detail: T('mathErr.detail', mathErrors), fix: T('mathErr.fix'), cost: 'mid', ask: T('mathErr.ask') });
  } else if (s.stress) {
    add({ sev: 'good', area: 'cpu', title: T('cpuStable.title'), detail: T('cpuStable.detail', s.stress.seconds, s.stress.threads) });
  }

  // ---- Cooling
  const st = s.stress;
  if (st) {
    if (st.perfLateAvg != null) {
      if (st.perfLateAvg < 80) {
        add({ sev: 'critical', area: 'cooling', penalty: 25, title: T('overheat.title'), detail: T('overheat.detail', st.perfLateAvg), fix: T('overheat.fix'), cost: 'cheap', ask: T('overheat.ask') });
      } else if (st.perfLateAvg < 97) {
        add({ sev: 'warn', area: 'cooling', penalty: sys.system.isLaptop ? 4 : 8, title: T('warm.title'), detail: T('warm.detail', st.perfLateAvg, sys.system.isLaptop), fix: T('warm.fix'), cost: 'cheap' });
      } else {
        add({ sev: 'good', area: 'cooling', title: T('coolOk.title'), detail: T('coolOk.detail', st.perfLateAvg, st.seconds) });
      }
    } else if (st.dropPct > 35) {
      add({ sev: 'warn', area: 'cooling', penalty: 10, title: T('sag.title'), detail: T('sag.detail', st.dropPct), cost: 'cheap' });
    }
    if (st.maxTempC != null) {
      const c = Math.round(st.maxTempC);
      if (st.maxTempC >= 95) add({ sev: 'critical', area: 'cooling', penalty: 15, title: T('cpuHot.title', c), detail: T('cpuHot.detail'), fix: T('cpuHot.fix'), cost: 'cheap' });
      else if (st.maxTempC >= 88) add({ sev: 'warn', area: 'cooling', penalty: 5, title: T('cpuWarm.title', c), detail: T('cpuWarm.detail'), cost: 'cheap' });
    }
  }

  // ---- GPU
  const g = s.gpu;
  if (!sys.gpus.length) {
    add({ sev: 'critical', area: 'gpu', penalty: 10, title: T('noDriver.title'), detail: T('noDriver.detail'), fix: T('noDriver.fix'), cost: 'free' });
  }
  if (g?.driverCrash) {
    add({ sev: 'critical', area: 'gpu', penalty: 30, title: T('gpuCrash.title'), detail: T('gpuCrash.detail'), ask: T('gpuCrash.ask'), cost: 'pricey' });
  } else if (g?.error) {
    add({ sev: 'warn', area: 'gpu', penalty: 5, title: T('gpuNoRun.title'), detail: t(`gpuErr.${g.error}`) });
  } else if (g) {
    const dgpu = sys.gpus.find((x) => x.discrete);
    const ranOnIgpu = dgpu && g.renderer && !squash(g.renderer).includes(squash(dgpu.name).replace(/nvidia|geforce|amd|radeon/g, '').slice(0, 6));
    if (ranOnIgpu) {
      add({ sev: 'info', area: 'gpu', title: T('ranOnIgpu.title'), detail: T('ranOnIgpu.detail', g.renderer) });
    } else if (dgpu && m.gpuScore >= 12) {
      const expected = m.gpuScore * GPU_FPS_PER_POINT;
      if (g.avgFps < expected * 0.3) {
        add({ sev: 'critical', area: 'gpu', penalty: 30, title: T('gpuSlow.title'), detail: T('gpuSlow.detail', dgpu.name, Math.round(expected), Math.round(g.avgFps)), fix: T('gpuSlow.fix'), cost: 'pricey', ask: T('gpuSlow.ask') });
      }
    }
    if (g.dropPct > 25) add({ sev: 'warn', area: 'gpu', penalty: 8, title: T('gpuSag.title'), detail: T('gpuSag.detail', g.dropPct), fix: T('gpuSag.fix'), cost: 'cheap' });
  }
  const gt = s.gpuTemp;
  if (gt != null) {
    if (gt >= 93) add({ sev: 'critical', area: 'gpu', penalty: 15, title: T('gpuHot.title', gt), detail: T('gpuHot.detail'), cost: 'cheap' });
    else if (gt >= 86) add({ sev: 'warn', area: 'gpu', penalty: 6, title: T('gpuWarm.title', gt), detail: T('gpuWarm.detail'), cost: 'cheap' });
  }

  // ---- RAM
  const r = s.ram;
  if (r && !r.skipped) {
    if (r.errors > 0) add({ sev: 'critical', area: 'ram', penalty: 45, cap: 30, title: T('ramErr.title'), detail: T('ramErr.detail', fmt.num(r.errors)), fix: T('ramErr.fix'), cost: 'mid', ask: T('ramErr.ask') });
    else add({ sev: 'good', area: 'ram', title: T('ramOk.title'), detail: T('ramOk.detail', fmt.mb(r.mb)) });
  }
  const sticks = sys.ram.sticks;
  const slowSticks = sticks.filter((x) => x.ratedMHz && x.runningMHz && x.ratedMHz > x.runningMHz * 1.1);
  if (slowSticks.length) {
    const mixed = new Set(sticks.map((x) => x.ratedMHz)).size > 1;
    add({ sev: 'warn', area: 'ram', penalty: 3,
      title: T('ramSlow.title'),
      detail: mixed
        ? T('ramSlow.mixed', sticks.map((x) => `${x.sizeGB} GB @ ${x.ratedMHz} MHz`).join(' + '), sticks[0].runningMHz)
        : T('ramSlow.single', slowSticks[0].ratedMHz, slowSticks[0].runningMHz, sys.system.isLaptop),
      fix: mixed ? T('ramSlow.fixMixed') : sys.system.isLaptop ? null : T('ramSlow.fixXmp'), cost: mixed ? 'cheap' : 'free' });
  }
  if (sys.ram.singleStick && sys.ram.totalGB >= 4) {
    add({ sev: 'warn', area: 'ram', penalty: 4, title: T('singleStick.title'), detail: T('singleStick.detail'), fix: T('singleStick.fix'), cost: 'cheap' });
  }

  // ---- Storage
  for (const d of sys.disks.filter((x) => !x.usb)) {
    const nm = `${d.name} (${fmt.gb(d.sizeGB)})`;
    if (/unhealthy/i.test(d.health || '') || (d.smart && !/ok|unknown|predicted/i.test(d.smart) && d.smart !== '')) {
      add({ sev: 'critical', area: 'storage', penalty: 40, cap: 35, title: T('diskFailing.title', nm), detail: T('diskFailing.detail'), fix: T('diskFailing.fix'), cost: 'mid', ask: T('diskFailing.ask') });
    } else if (/warning/i.test(d.health || '')) {
      add({ sev: 'warn', area: 'storage', penalty: 20, title: T('diskWarn.title', nm), detail: T('diskWarn.detail'), fix: T('diskWarn.fix'), cost: 'mid' });
    }
    if (d.wearPct != null) {
      if (d.wearPct >= 80) add({ sev: 'critical', area: 'storage', penalty: 25, title: T('ssdWornOut.title', d.wearPct, nm), detail: T('ssdWornOut.detail'), fix: T('ssdWornOut.fix'), cost: 'mid' });
      else if (d.wearPct >= 50) add({ sev: 'warn', area: 'storage', penalty: 10, title: T('ssdWorn.title', d.wearPct, nm), detail: T('ssdWorn.detail'), cost: 'mid' });
    }
    if ((d.readErrors || 0) > 0 || (d.writeErrors || 0) > 0) add({ sev: 'warn', area: 'storage', penalty: 15, title: T('diskErrors.title', nm), detail: T('diskErrors.detail'), cost: 'mid' });
    if (d.powerOnHours != null) {
      const hdd = /hdd|hard/i.test(d.kind);
      if (hdd && d.powerOnHours > 25000) add({ sev: 'warn', area: 'storage', penalty: 10, title: T('oldHdd.title', fmt.hours(d.powerOnHours)), detail: T('oldHdd.detail'), fix: T('oldHdd.fix'), cost: 'cheap' });
      else if (!hdd && d.powerOnHours > 30000) add({ sev: 'warn', area: 'storage', penalty: 5, title: T('oldSsd.title', fmt.hours(d.powerOnHours)), detail: T('oldSsd.detail'), cost: 'none' });
      else if (d.powerOnHours < 300) add({ sev: 'good', area: 'storage', title: T('newDisk.title', d.powerOnHours), detail: T('newDisk.detail') });
    }
    if (d.tempC && d.tempC >= 70) add({ sev: 'warn', area: 'storage', penalty: 4, title: T('diskHot.title', d.tempC), detail: T('diskHot.detail'), cost: 'cheap' });
  }
  if (m.bootKind === 'hdd') add({ sev: 'warn', area: 'storage', penalty: 8, title: T('bootHdd.title'), detail: T('bootHdd.detail'), fix: T('bootHdd.fix'), cost: 'cheap' });
  const dk = s.disk;
  // Fast at first, then a collapse once the SSD's cache is full.
  const cliff = dk && !dk.error && dk.deep && dk.maxMBs && dk.minMBs < 150 && dk.minMBs < dk.maxMBs * 0.25;
  if (dk && !dk.error) {
    if (m.bootKind === 'nvme' && dk.writeMBs < 250 && !cliff) add({ sev: 'warn', area: 'storage', penalty: 6, title: T('ssdSlow.title'), detail: T('ssdSlow.detail', fmt.num(dk.writeMBs)), cost: 'cheap' });
    if (dk.syncIops < 60) add({ sev: 'warn', area: 'storage', penalty: 5, title: T('iopsSlow.title'), detail: T('iopsSlow.detail', dk.syncIops), cost: 'cheap' });
    if (dk.verifyErrors > 0) {
      add({ sev: 'critical', area: 'storage', penalty: 35, cap: 35, title: T('corrupt.title'), detail: T('corrupt.detail', dk.verifyErrors), fix: T('corrupt.fix'), cost: 'mid', ask: T('corrupt.ask') });
    } else if (dk.verifyErrors === 0) {
      add({ sev: 'good', area: 'storage', title: T('integrityOk.title'), detail: T('integrityOk.detail', fmt.mb(dk.sizeMB)) });
    }
    if (cliff) add({ sev: 'warn', area: 'storage', penalty: 6, title: T('cliff.title'), detail: T('cliff.detail', fmt.num(dk.maxMBs), fmt.num(dk.minMBs)), fix: T('cliff.fix'), cost: 'cheap' });
  }
  const cVol = sys.volumes.find((v) => /^c:/i.test(v.mount));
  if (cVol && cVol.usedPct >= 90) add({ sev: 'info', area: 'storage', penalty: 1, title: T('cFull.title', cVol.usedPct), detail: T('cFull.detail', fmt.gb(cVol.freeGB)), fix: T('cFull.fix'), cost: 'free' });

  // ---- Displays
  for (const d of sys.displays) {
    const name = displayName(d);
    if (d.maxHz && d.hz && d.maxHz > d.hz + 5) {
      add({ sev: 'info', area: 'display', title: T('hzLow.title', name, d.hz, d.maxHz), detail: T('hzLow.detail'), fix: T('hzLow.fix'), action: { label: T('openDisplay'), uri: 'ms-settings:display-advanced' }, cost: 'free' });
    }
    if (d.nativeWidth && d.width && d.nativeWidth > d.width) {
      add({ sev: 'info', area: 'display', title: T('lowRes.title', name), detail: T('lowRes.detail', d.width, d.height, d.nativeWidth, d.nativeHeight), action: { label: T('openDisplay'), uri: 'ms-settings:display' }, cost: 'free' });
    }
  }

  // ---- Battery
  const b = sys.battery;
  if (b.has && b.healthPct != null) {
    const wear = T('batWear', b.healthPct, fmt.dec(b.maxWh), fmt.dec(b.designedWh));
    if (b.healthPct < 50) add({ sev: 'warn', area: 'battery', penalty: 15, title: T('batCooked.title'), detail: `${wear} ${T('batCooked.detail')}`, fix: T('batCooked.fix'), cost: 'mid', ask: T('batCooked.ask') });
    else if (b.healthPct < 70) add({ sev: 'warn', area: 'battery', penalty: 8, title: T('batWorn.title'), detail: `${wear} ${T('batWorn.detail')}`, cost: 'mid', ask: T('batWorn.ask') });
    else if (b.healthPct < 80) add({ sev: 'info', area: 'battery', penalty: 3, title: T('batSome.title'), detail: wear, cost: 'mid' });
    else add({ sev: 'good', area: 'battery', title: T('batOk.title', b.healthPct), detail: wear });
    if (b.cycles && b.cycles > 800) add({ sev: 'warn', area: 'battery', penalty: 5, title: T('batCycles.title', b.cycles), detail: T('batCycles.detail'), cost: 'mid' });
    if (!b.plugged) add({ sev: 'info', area: 'app', title: T('onBattery.title'), detail: T('onBattery.detail') });
  } else if (m.isLaptop && !b.has) {
    add({ sev: 'warn', area: 'battery', penalty: 10, title: T('noBattery.title'), detail: T('noBattery.detail'), cost: 'mid', ask: T('noBattery.ask') });
  }

  // ---- Windows
  const w = sys.windows;
  if (w.activated === false) add({ sev: 'warn', area: 'windows', penalty: 5, title: T('notActivated.title'), detail: T('notActivated.detail'), cost: 'mid', ask: T('notActivated.ask') });
  if (w.sketchyActivation) add({ sev: 'warn', area: 'windows', penalty: 6, title: T('cracked.title'), detail: T('cracked.detail'), cost: 'mid', ask: T('cracked.ask') });
  if (w.installedDaysAgo != null && w.installedDaysAgo <= 3) add({ sev: 'info', area: 'windows', title: T('freshInstall.title', w.installedDaysAgo), detail: T('freshInstall.detail') });

  // ---- Network
  if (m.isLaptop && !sys.network.wifi) add({ sev: 'warn', area: 'network', penalty: 10, title: T('noWifi.title'), detail: T('noWifi.detail'), cost: 'cheap', ask: T('noWifi.ask') });
  if (!sys.network.online) add({ sev: 'info', area: 'network', title: T('offline.title'), detail: T('offline.detail') });

  // ---- Hands-on & sniff test
  const HO = {
    pixels: { area: 'display', pen: 10, cost: 'pricey' },
    keyboard: { area: 'ports', pen: 10, cost: 'mid', ask: true },
    speakers: { area: 'ports', pen: 8, cost: 'mid' },
    mic: { area: 'ports', pen: 5, cost: 'cheap' },
    webcam: { area: 'ports', pen: 5, cost: 'cheap' },
    usb: { area: 'ports', pen: 6, cost: 'mid' },
    touchpad: { area: 'ports', pen: 8, cost: 'mid' },
    battery: { area: 'battery', pen: 10, cost: 'mid', ask: true },
  };
  const rt = s.handsOn?.battery?.runtimeH;
  if (rt != null && rt > 0) {
    if (rt < 1) add({ sev: 'warn', area: 'battery', penalty: 8, title: T('runtimeShort.title', Math.round(rt * 60)), detail: T('runtimeShort.detail'), cost: 'mid' });
    else if (rt < 2.5) add({ sev: 'info', area: 'battery', title: T('runtimeMid.title', fmt.dec(rt)), detail: T('runtimeMid.detail') });
    else add({ sev: 'good', area: 'battery', title: T('runtimeOk.title', fmt.dec(rt)), detail: T('runtimeOk.detail') });
  }
  for (const [k, v] of Object.entries(s.handsOn || {})) {
    const h = HO[k];
    if (!h || v?.result !== 'fail') continue;
    const extra = v.missing?.length ? ` ${T('keysMissing', v.missing.slice(0, 20).join(', '))}` : '';
    add({ sev: 'warn', area: h.area, penalty: h.pen, title: T(`ho.${k}.title`), detail: T(`ho.${k}.detail`) + extra, cost: h.cost, ask: h.ask ? T(`ho.${k}.ask`) : null });
  }
  for (const item of s.sniff || []) {
    if (item.answer === 'bad') add({ sev: item.critical ? 'critical' : 'warn', area: 'physical', penalty: item.penalty, title: t(`sniff.${item.id}.badTitle`), detail: t(`sniff.${item.id}.badDetail`), cost: item.cost, ask: t(`sniff.${item.id}.ask`) || null });
  }

  // ---- Background apps
  if ((s.miners || []).length) add({ sev: 'critical', area: 'system', penalty: 15, title: T('miner.title'), detail: T('miner.detail', s.miners.join(', ')), ask: T('miner.ask'), cost: 'none' });
  if ((s.bgAtStart || []).length) add({ sev: 'info', area: 'app', title: T('appsOpen.title'), detail: T('appsOpen.detail', s.bgAtStart.join(', '), s.bgAtStart.length > 1) });

  // ---- Listing
  F.push(...listingFindings(s.claims, s, m).map((f) => ({ penalty: 0, ...f })));

  // ---- Graphics memory (deep test)
  const vr = s.vram;
  if (vr?.errors > 0) {
    add({ sev: 'critical', area: 'gpu', penalty: 30, cap: 40, title: T('vramErr.title'), detail: T('vramErr.detail', fmt.num(vr.errors), fmt.mb(vr.testedMB)), ask: T('vramErr.ask'), cost: 'pricey' });
  } else if (vr?.inconclusive) {
    add({ sev: 'info', area: 'gpu', title: T('vramUnsure.title'), detail: T('vramUnsure.detail') });
  } else if (vr && !vr.error) {
    add({ sev: 'good', area: 'gpu', title: T('vramOk.title'), detail: T('vramOk.detail', fmt.mb(vr.testedMB)) });
  }
  if (g && !g.error && g.frames > 50 && g.stutters / g.frames > 0.05) {
    add({ sev: 'warn', area: 'gpu', penalty: 4, title: T('stutter.title'), detail: T('stutter.detail', g.stutters, fmt.num(g.frames)), fix: T('stutter.fix'), cost: 'free' });
  }

  // ---- Did the PC struggle just running the test?
  const tm = s.timing;
  if (tm?.totalSec && tm.expectedSec && tm.totalSec > tm.expectedSec * 1.6) {
    add({ sev: 'warn', area: 'system', title: T('struggled.title'), detail: T('struggled.detail', fmt.duration(tm.totalSec), fmt.duration(tm.expectedSec)) });
  }
  if (tm?.scanSec > 40) add({ sev: 'info', area: 'system', title: T('slowScan.title', Math.round(tm.scanSec)), detail: T('slowScan.detail') });

  // ---- Scores
  // Condition: is anything broken or worn out? Power: how capable is it today?
  const penalty = F.reduce((a, f) => a + (f.penalty || 0), 0);
  let condition = Math.max(0, 100 - penalty);
  const caps = F.filter((f) => f.cap != null).map((f) => f.cap);
  if (caps.length) condition = Math.min(condition, ...caps);
  condition = Math.round(condition);
  const power = computePower(m);
  const score = power == null ? condition : Math.round(condition * 0.55 + power * 0.45);
  const doneness = DONENESS.find((d) => score >= d.min);
  const powerTier = power == null ? null : POWER.find((p) => power >= p.min);
  // A healthy but ancient PC isn't "fresh": say so plainly.
  const old = condition >= 60 && power != null ? OLD_VERDICT.find((o) => power < o.below) : null;
  const headline = old ? t(`old.${old.key}.headline`) : t(`doneness.${doneness.key}.headline`);
  const sub = old ? t(`old.${old.key}.sub`) : t(`doneness.${doneness.key}.sub`);

  const order = { critical: 0, warn: 1, info: 2, good: 3 };
  F.sort((a, b) => order[a.sev] - order[b.sev] || (b.penalty || 0) - (a.penalty || 0));

  const purposes = (s.purposes || []).map((id) => evaluatePurpose(id, m));

  return { m, findings: F, score, condition, power, powerTier, doneness, headline, sub, purposes, components: components(s, m, F), questions: sellerQuestions(F, s) };
}

export const fmtDuration = (sec) => fmt.duration(sec);

function sellerQuestions(F, s) {
  const qs = F.map((f) => f.ask).filter(Boolean);
  qs.push(t('questions.why'), t('questions.repaired'), t('questions.receipt'));
  if ((s.purposes || []).some((p) => ['esports', 'aaa', 'ai'].includes(p)) && s.sys.gpus.some((g) => g.discrete)) qs.push(t('questions.mining'));
  return [...new Set(qs)];
}

// ---------- per-component cards ----------
function statusFor(area, F) {
  const fs = F.filter((f) => f.area === area);
  if (fs.some((f) => f.sev === 'critical')) return 'bad';
  if (fs.some((f) => f.sev === 'warn')) return 'warn';
  return 'good';
}

function components(s, m, F) {
  const C = (k, ...a) => t(`comp.${k}`, ...a);
  const sys = s.sys;
  const cards = [];
  const cpuSpeed = m.cpuMulti == null ? '' : C(`cpuSpeed.${m.cpuMulti >= 15000 ? 'beast' : m.cpuMulti >= 8000 ? 'fast' : m.cpuMulti >= 4500 ? 'mid' : m.cpuMulti >= 2500 ? 'entry' : 'slow'}`);
  cards.push({
    area: 'cpu', emoji: '🧠', name: C('cpu'), status: statusFor('cpu', F),
    main: sys.cpu.name,
    plain: `${C('coresThreads', sys.cpu.cores, sys.cpu.threads)} ${cpuSpeed}`,
    details: [
      [C('singleScore'), fmt.num(s.cpu?.single)],
      [C('multiScore'), fmt.num(s.cpu?.multi)],
      [C('baseClock'), sys.cpu.baseGHz ? `${fmt.dec(sys.cpu.baseGHz, 2)} GHz` : '—'],
      [C('overclockable'), sys.cpu.unlocked ? C('overclockYes') : t('common.no')],
      [C('virtualization'), sys.cpu.virtualization == null ? '—' : sys.cpu.virtualization ? C('enabled') : C('disabledBios')],
      [C('scale'), 'Cinebench R23'],
    ],
  });
  const st = s.stress;
  cards.push({
    area: 'cooling', emoji: '🌡️', name: C('cooling'), status: st ? statusFor('cooling', F) : 'unknown',
    main: !st ? C('notTested') : st.perfLateAvg == null ? C('slowdown', st.dropPct) : st.perfLateAvg >= 97 ? C('keepsCool') : st.perfLateAvg >= 80 ? C('getsWarm') : C('overheats'),
    plain: st ? C('coolingPlain', st.seconds) : '',
    details: st ? [
      [C('speedEnd'), st.perfLateAvg != null ? `${st.perfLateAvg}%` : '—'],
      [C('peakSpeed'), st.peakPerf != null ? `${st.peakPerf}%` : '—'],
      [C('drop'), `${st.dropPct}%`],
      [C('maxTemp'), st.maxTempC != null ? `${Math.round(st.maxTempC)}°C` : C('notReadableAdmin')],
      [C('calcErrors'), String(st.errors)],
    ] : [],
  });
  const g = s.gpu;
  cards.push({
    area: 'gpu', emoji: '🎨', name: C('gpu'), status: statusFor('gpu', F),
    main: sys.gpus.map((x) => x.name).join(' + ') || C('noDriver'),
    plain: m.gpu?.discrete ? C('dedicated', fmt.dec(m.vramGB)) : C('builtinOnly'),
    details: [
      [C('eggTest'), g?.avgFps ? C('fpsLine', fmt.dec(g.avgFps), fmt.dec(g.lowFps)) : g?.error ? C('failed') : '—'],
      [C('tier'), m.gpuScore ? fmt.dec(m.gpuScore) : '—'],
      [C('ranOn'), g?.renderer || '—'],
      [C('tempAfter'), s.gpuTemp != null ? `${s.gpuTemp}°C` : C('notReadable')],
      [C('driverVersion'), m.gpu?.driver || '—'],
    ],
  });
  cards.push({
    area: 'ram', emoji: '🧮', name: C('ram'), status: statusFor('ram', F),
    main: `${m.ramGB} GB ${sys.ram.type}`,
    plain: C('sticks', sys.ram.sticks.length, sys.ram.sticks[0]?.runningMHz),
    details: [
      ...sys.ram.sticks.map((x, i) => [C('stick', i + 1, x.slot), C('stickLine', x.sizeGB, x.maker || '?', x.ratedMHz || '?', x.runningMHz || '?')]),
      [C('memTest'), s.ram ? (s.ram.skipped ? C('memSkipped') : C('memResult', fmt.mb(s.ram.mb), s.ram.errors)) : '—'],
    ],
  });
  const internal = sys.disks.filter((d) => !d.usb);
  const notSeen = sys.isAdmin ? t('common.notReported') : t('common.runAsAdminToSee');
  cards.push({
    area: 'storage', emoji: '💾', name: C('storage'), status: statusFor('storage', F),
    main: internal.map((d) => `${fmt.gb(d.sizeGB)} ${diskKind(d.kind)}`).join(' + ') || C('noneFound'),
    plain: s.disk?.writeMBs ? `${C('writes', fmt.num(s.disk.writeMBs), s.disk.readMBs ? fmt.num(s.disk.readMBs) : null)} ${C(`speedWord.${s.disk.writeMBs > 1000 ? 'vfast' : s.disk.writeMBs > 300 ? 'fast' : s.disk.writeMBs > 100 ? 'ok' : 'slow'}`)}` : '',
    details: [
      ...internal.flatMap((d) => [
        [d.name, `${fmt.gb(d.sizeGB)} ${diskKind(d.kind)}${d.isBoot ? C('windowsDrive') : ''}`],
        [C('health'), d.health || d.smart || '—'],
        [C('usedFor'), d.powerOnHours != null ? fmt.hours(d.powerOnHours) : notSeen],
        [C('wear'), d.wearPct != null ? `${d.wearPct}%` : notSeen],
      ]),
      [C('smallFile'), s.disk?.syncIops ? C('savesPerSec', fmt.num(s.disk.syncIops)) : '—'],
      ...sys.volumes.map((v) => [C('driveFree', v.mount), C('freeOf', fmt.gb(v.freeGB), fmt.gb(v.sizeGB))]),
    ],
  });
  const pix = s.handsOn?.pixels?.result;
  cards.push({
    area: 'display', emoji: '🖥️', name: C('display'), status: statusFor('display', F) === 'good' && F.some((f) => f.area === 'display' && f.sev === 'info') ? 'warn' : statusFor('display', F),
    main: sys.displays.map((d) => `${d.nativeWidth}×${d.nativeHeight} @ ${d.maxHz} Hz`).join(' + ') || t('common.none'),
    plain: sys.displays.map((d) => `${displayName(d)}${d.sizeInch ? ` (${fmt.dec(d.sizeInch)}")` : ''}`).join(', '),
    details: [
      ...sys.displays.flatMap((d) => [
        [displayName(d), `${d.builtin ? C('builtin') : d.connection || C('external')}${d.year ? C('made', d.year) : ''}`],
        [C('current'), `${d.width}×${d.height} @ ${d.hz} Hz`],
        [C('best'), `${d.nativeWidth}×${d.nativeHeight} @ ${d.maxHz} Hz`],
      ]),
      [C('measuredHz'), s.measuredHz ? `${s.measuredHz} Hz` : '—'],
      [C('deadPixel'), pix === 'pass' ? C('passed') : pix === 'fail' ? C('failed') : pix === 'skip' ? C('resSkipped') : C('notDone')],
    ],
  });
  if (sys.battery.has || m.isLaptop) {
    const bt = sys.battery;
    cards.push({
      area: 'battery', emoji: '🔋', name: C('battery'), status: statusFor('battery', F),
      main: bt.healthPct != null ? C('batHealth', bt.healthPct) : bt.has ? C('healthUnknown') : C('notDetected'),
      plain: bt.healthPct != null ? C('holds', fmt.dec(bt.maxWh), fmt.dec(bt.designedWh)) : '',
      details: [
        [C('cycles'), bt.cycles ? String(bt.cycles) : t('common.notReported')],
        [C('currently'), bt.has ? `${bt.percent}%${bt.plugged ? C('pluggedIn') : C('onBattery')}` : '—'],
        [C('model'), bt.model || '—'],
      ],
    });
  }
  const w = sys.windows;
  cards.push({
    area: 'windows', emoji: '🪟', name: C('windows'), status: statusFor('windows', F),
    main: w.name || 'Windows',
    plain: w.activated == null ? C('activationUnknown') : w.activated ? (w.sketchyActivation ? C('activatedSus') : C('activatedOk')) : C('notActivated'),
    details: [
      [C('build'), w.build || '—'],
      [C('licenseType'), w.channel || '—'],
      [C('installed'), w.installDate ? C('daysAgo', fmt.date(w.installDate), w.installedDaysAgo) : '—'],
      [C('pcModel'), `${sys.system.maker || ''} ${sys.system.model || ''}`.trim() || '—'],
      [C('motherboard'), sys.system.board ? `${sys.system.board.mfr} ${sys.system.board.product}` : '—'],
      ['BIOS', sys.system.bios ? `${sys.system.bios.version} (${sys.system.bios.date ? new Date(sys.system.bios.date).getFullYear() : '?'})` : '—'],
    ],
  });
  const n = sys.network;
  cards.push({
    area: 'network', emoji: '📶', name: C('network'), status: statusFor('network', F),
    main: [n.wifi && 'Wi-Fi', n.ethernet && 'Ethernet'].filter(Boolean).join(' + ') || C('noAdapters'),
    plain: n.online ? C('online') : C('offline'),
    details: n.adapters.map((a) => [a.name, `${a.up ? C('connected') : C('notConnected')}${a.speedMbps ? C('link', a.speedMbps) : ''}`]),
  });
  const ho = s.handsOn || {};
  const hoKeys = Object.keys(ho);
  if (hoKeys.length || (s.sniff || []).length) {
    const label = { pass: C('resWorks'), fail: C('resProblem'), skip: C('resSkipped') };
    const tried = hoKeys.filter((k) => ho[k].result !== 'skip');
    cards.push({
      area: 'ports', emoji: '🔌', name: C('ports'), status: statusFor('ports', F) === 'good' && statusFor('physical', F) === 'good' ? 'good' : statusFor('physical', F) === 'bad' ? 'bad' : 'warn',
      main: tried.length ? C('testsPassed', hoKeys.filter((k) => ho[k].result === 'pass').length, tried.length) : C('eyeballOnly'),
      plain: C('portsPlain'),
      details: [
        ...hoKeys.map((k) => [t(`tests.${k}.name`), label[ho[k].result] || '—']),
        ...(s.sniff || []).filter((i) => i.answer).map((i) => [t(`sniff.${i.id}.short`), i.answer === 'good' ? C('looksFine') : i.answer === 'bad' ? C('resProblem') : C('resSkipped')]),
      ],
    });
  }
  return cards;
}
