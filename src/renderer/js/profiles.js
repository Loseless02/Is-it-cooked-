// "What do you need it for?" Each purpose lists what matters and the bars to clear.
// CPU scores are on a Cinebench-R23-like scale; GPU scores are RTX 4090 = 100.
// Names and descriptions: t(`purposes.${id}.name|desc`).
import { t } from './i18n.js';

export const PURPOSES = [
  { id: 'office', emoji: '📚' },
  { id: 'media', emoji: '🍿' },
  { id: 'esports', emoji: '🎮' },
  { id: 'aaa', emoji: '🐉' },
  { id: 'streaming', emoji: '📡' },
  { id: 'creator', emoji: '🎬' },
  { id: 'coding', emoji: '💻' },
  { id: 'ai', emoji: '🤖' },
  { id: 'portable', emoji: '🎒' },
];

const rank = { fail: 0, weak: 1, ok: 2, great: 3 };

// value >= great → great, >= ok → ok, >= weak → weak, else fail
function tier(value, [weak, ok, great]) {
  if (value == null || Number.isNaN(value)) return null;
  if (value >= great) return 'great';
  if (value >= ok) return 'ok';
  if (value >= weak) return 'weak';
  return 'fail';
}

function check(label, kind, status, value, custom) {
  if (!status) return null;
  return { label, status, value, note: custom || (kind ? t(`profiles.notes.${kind}.${status}`) : '') };
}

function storageTier(m) {
  if (m.bootKind === 'nvme') return 'great';
  if (m.bootKind === 'ssd') return 'ok';
  if (m.bootKind === 'hdd') return 'weak';
  return null;
}

export function evaluatePurpose(id, m) {
  const P = (k) => t(`profiles.${k}`);
  const c = [];
  const cpuS = (bars) => c.push(check(P('cpu1'), 'cpu', tier(m.cpuSingle, bars), m.cpuSingle));
  const cpuM = (bars) => c.push(check(P('cpuAll'), 'cpu', tier(m.cpuMulti, bars), m.cpuMulti));
  const ram = (bars) => c.push(check(P('ram'), 'ram', tier(m.ramGB, bars), `${m.ramGB} GB`));
  const gpu = (bars) => c.push(check(P('graphics'), 'gpu', tier(m.gpuScore, bars), m.gpuName || t('common.none')));
  const vram = (bars) => c.push(check(P('vram'), 'vram', m.vramGB == null ? null : tier(m.vramGB, bars), `${m.vramGB} GB`));
  const storage = (hddStatus = 'weak') => {
    let s = storageTier(m);
    if (s === 'weak') s = hddStatus;
    c.push(check(P('storage'), 'storage', s, t(`profiles.storageLabel.${m.bootKind || 'unknown'}`)));
  };
  const space = (bars) => c.push(check(P('space'), 'space', tier(m.storageGB, bars), `${m.storageGB} GB`));

  switch (id) {
    case 'office':
      cpuS([450, 650, 950]);
      ram([4, 8, 16]);
      storage('weak');
      break;
    case 'media':
      cpuS([300, 450, 700]);
      ram([4, 6, 8]);
      if (m.bestDisplay) c.push(check(P('screen'), null, m.bestDisplay.w >= 1920 ? 'great' : m.bestDisplay.w >= 1366 ? 'ok' : 'weak', `${m.bestDisplay.w}×${m.bestDisplay.h}`, m.bestDisplay.w >= 1920 ? P('fullHd') : P('lowRes')));
      break;
    case 'esports':
      cpuS([750, 1050, 1450]);
      cpuM([2500, 4500, 8000]);
      gpu([3.5, 8, 18]);
      ram([8, 12, 16]);
      if (m.maxHz) c.push(check(P('screenSpeed'), null, m.maxHz >= 144 ? 'great' : m.maxHz >= 90 ? 'ok' : 'weak', `${m.maxHz} Hz`, m.maxHz >= 144 ? P('hz144') : m.maxHz >= 90 ? P('hz90') : P('hz60')));
      break;
    case 'aaa':
      cpuS([950, 1250, 1650]);
      cpuM([4000, 7000, 12000]);
      gpu([8, 18, 35]);
      vram([4, 6, 10]);
      ram([8, 16, 32]);
      storage('fail');
      break;
    case 'streaming':
      cpuM([4000, 7500, 13000]);
      gpu([6, 14, 28]);
      ram([8, 16, 32]);
      c.push(check(P('encoder'), null, m.hwEncoder === 'nvenc' ? 'great' : m.hwEncoder ? 'ok' : 'weak', m.hwEncoder === 'nvenc' ? 'NVIDIA NVENC' : m.hwEncoder === 'amf' ? 'AMD AMF' : m.hwEncoder === 'qsv' ? 'Intel Quick Sync' : P('encNone'),
        m.hwEncoder === 'nvenc' ? P('encNvenc') : m.hwEncoder ? P('encHw') : P('encCpu')));
      c.push(check(P('internet'), null, m.online ? 'ok' : 'weak', m.online ? P('online') : P('offline'), m.online ? P('onlineNote') : P('offlineNote')));
      break;
    case 'creator':
      cpuM([4000, 8000, 15000]);
      ram([8, 16, 32]);
      gpu([4, 12, 28]);
      vram([2, 4, 8]);
      storage('weak');
      space([250, 500, 1000]);
      break;
    case 'coding':
      cpuS([700, 1000, 1400]);
      cpuM([3000, 6000, 12000]);
      ram([8, 16, 32]);
      storage('weak');
      break;
    case 'ai': {
      vram([4, 8, 16]);
      ram([8, 16, 32]);
      gpu([8, 20, 40]);
      const vendorStatus = m.gpuVendor === 'nvidia' ? 'great' : m.gpuVendor === 'amd' ? 'ok' : 'weak';
      c.push(check(P('gpuBrand'), null, vendorStatus, m.gpuVendor === 'nvidia' ? 'NVIDIA (CUDA)' : m.gpuVendor === 'amd' ? 'AMD' : P('integrated'),
        vendorStatus === 'great' ? P('nvidiaNote') : vendorStatus === 'ok' ? P('amdNote') : P('noGpuNote')));
      space([250, 500, 1000]);
      break;
    }
    case 'portable':
      if (!m.isLaptop) {
        c.push({ label: P('portability'), status: 'fail', value: P('desktop'), note: P('desktopNote') });
      } else {
        const bs = tier(m.batteryHealth, [50, 70, 85]);
        c.push(check(P('batteryHealth'), null, bs, m.batteryHealth != null ? `${m.batteryHealth}%` : '?', bs ? t(`profiles.bat.${bs}`) : ''));
        c.push(check(P('wifi'), null, m.wifi ? 'great' : 'fail', m.wifi ? t('common.yes') : P('wifiNotFound'), m.wifi ? P('wifiYes') : P('wifiNo')));
        cpuS([450, 650, 950]);
        ram([4, 8, 16]);
      }
      break;
  }

  const checks = c.filter(Boolean);
  const worst = Math.min(...checks.map((x) => rank[x.status]));
  const greatCount = checks.filter((x) => x.status === 'great').length;
  let verdict;
  if (worst === 0) verdict = 'no';
  else if (worst === 1) verdict = 'meh';
  else if (greatCount >= Math.ceil(checks.length * 0.6)) verdict = 'great';
  else verdict = 'good';
  return { id, checks, verdict };
}
