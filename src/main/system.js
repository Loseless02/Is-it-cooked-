// Hardware scan. Everything comes from ONE PowerShell process: every extra PowerShell launch
// costs seconds on an old PC with a hard drive, so we never start more than we need.
const http = require('node:http');
const { execFile } = require('node:child_process');
const { runPSJson } = require('./ps');

// Virtual / remote-desktop display adapters that are not real GPUs.
const FAKE_ADAPTER = /(idd|virtual|basic display|basic render|parsec|anyviewer|remote|citrix|vmware|hyper-v|spacedesk|oray|sunlogin|todesk|displaylink|usb mobile monitor|mirage|splashtop|teamviewer)/i;
const LAPTOP_CHASSIS = [8, 9, 10, 11, 14, 30, 31, 32];
const MEM_TYPES = { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 29: 'LPDDR3', 30: 'LPDDR4', 34: 'DDR5', 35: 'LPDDR5' };

const WIN_SCRIPT = String.raw`
$ErrorActionPreference='SilentlyContinue'
$r=@{}
$r.isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$cs = Get-CimInstance Win32_ComputerSystem
$r.cs = @{ maker=[string]$cs.Manufacturer; model=[string]$cs.Model; totalMem=[double]$cs.TotalPhysicalMemory; pcType=[int]$cs.PCSystemType }
$r.mem = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object { @{ slot=[string]$_.DeviceLocator; cap=[double]$_.Capacity; rated=[int]$_.Speed; conf=[int]$_.ConfiguredClockSpeed; mfr=[string]$_.Manufacturer; part=([string]$_.PartNumber).Trim(); type=[int]$_.SMBIOSMemoryType; ff=[int]$_.FormFactor } })
$r.memSlots = [int](Get-CimInstance Win32_PhysicalMemoryArray | Measure-Object MemoryDevices -Sum).Sum
$os = Get-CimInstance Win32_OperatingSystem
$r.os = @{ caption=[string]$os.Caption; build=[string]$os.BuildNumber; arch=[string]$os.OSArchitecture; installDate=$os.InstallDate.ToString('o'); lastBoot=$os.LastBootUpTime.ToString('o') }
$r.chassis = @((Get-CimInstance Win32_SystemEnclosure).ChassisTypes | ForEach-Object { [int]$_ })
$c = Get-CimInstance Win32_Processor | Select-Object -First 1
$r.cpu = @{ name=([string]$c.Name).Trim(); maker=[string]$c.Manufacturer; base=[int]$c.MaxClockSpeed; cores=[int]$c.NumberOfCores; threads=[int]$c.NumberOfLogicalProcessors; socket=[string]$c.SocketDesignation; virt=[bool]$c.VirtualizationFirmwareEnabled }
$b = Get-CimInstance Win32_BIOS
$r.bios = @{ vendor=[string]$b.Manufacturer; version=[string]$b.SMBIOSBIOSVersion; date=$(if($b.ReleaseDate){$b.ReleaseDate.ToString('o')}else{$null}) }
$bb = Get-CimInstance Win32_BaseBoard
$r.board = @{ mfr=[string]$bb.Manufacturer; product=[string]$bb.Product }
$ddStatus = @{}; Get-CimInstance Win32_DiskDrive | ForEach-Object { $ddStatus[[string]$_.Index] = [string]$_.Status }
$r.disks = @()
Get-PhysicalDisk | ForEach-Object {
  $d = $_; $rc = $null
  try { $rc = $d | Get-StorageReliabilityCounter -ErrorAction Stop } catch {}
  $r.disks += @{ id=[string]$d.DeviceId; name=[string]$d.FriendlyName; media=[string]$d.MediaType; bus=[string]$d.BusType; health=[string]$d.HealthStatus; status=$ddStatus[[string]$d.DeviceId]; size=[double]$d.Size; fw=[string]$d.FirmwareVersion; poh=$rc.PowerOnHours; wear=$rc.Wear; temp=$rc.Temperature; readUnc=$rc.ReadErrorsUncorrected; writeUnc=$rc.WriteErrorsUncorrected; hasCounters=($rc -ne $null) }
}
$r.bootDisk = [string](Get-Partition -DriveLetter ($env:SystemDrive.TrimEnd(':')) | Select-Object -First 1).DiskNumber
$r.volumes = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { @{ mount=[string]$_.DeviceID; size=[double]$_.Size; free=[double]$_.FreeSpace } })
$vram = @{}
Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}' | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  if ($p.DriverDesc -and $p.'HardwareInformation.qwMemorySize') { $vram[[string]$p.DriverDesc] = [double]$p.'HardwareInformation.qwMemorySize' }
}
$r.gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { @{ name=[string]$_.Name; vendor=[string]$_.AdapterCompatibility; driver=[string]$_.DriverVersion; ram=[double]$_.AdapterRAM; qw=$vram[[string]$_.Name] } })
$lic = Get-CimInstance SoftwareLicensingProduct -Filter "ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" -Property LicenseStatus,Description,ProductKeyChannel,KeyManagementServiceMachine,Name | Select-Object -First 1
$r.license = @{ status=[int]$lic.LicenseStatus; desc=[string]$lic.Description; kms=[string]$lic.KeyManagementServiceMachine; channel=[string]$lic.ProductKeyChannel; found=($lic -ne $null) }
$mon = @{}
Get-CimInstance -Namespace root/wmi WmiMonitorID | ForEach-Object { $mon[[string]$_.InstanceName] = @{ inst=[string]$_.InstanceName; name=(($_.UserFriendlyName | Where-Object {$_ -ne 0} | ForEach-Object {[char]$_}) -join ''); year=[int]$_.YearOfManufacture } }
Get-CimInstance -Namespace root/wmi WmiMonitorBasicDisplayParams | ForEach-Object { if ($mon[[string]$_.InstanceName]) { $mon[[string]$_.InstanceName].w = [int]$_.MaxHorizontalImageSize; $mon[[string]$_.InstanceName].h = [int]$_.MaxVerticalImageSize } }
Get-CimInstance -Namespace root/wmi WmiMonitorConnectionParams | ForEach-Object { if ($mon[[string]$_.InstanceName]) { $mon[[string]$_.InstanceName].tech = [long]$_.VideoOutputTechnology } }
$r.monitors = @($mon.Values)
$bs = Get-WmiObject -Namespace 'root\wmi' -Class BatteryStaticData | Select-Object -First 1
if (-not $bs) { $bs = Get-CimInstance -Namespace root/wmi BatteryStaticData | Select-Object -First 1 }
$bf = Get-CimInstance -Namespace root/wmi BatteryFullChargedCapacity | Select-Object -First 1
$bc = Get-CimInstance -Namespace root/wmi BatteryCycleCount | Select-Object -First 1
$bst = Get-CimInstance -Namespace root/wmi BatteryStatus | Select-Object -First 1
$wb = Get-CimInstance Win32_Battery | Select-Object -First 1
$r.battery = @{ has=($wb -ne $null -or $bs -ne $null); design=[double]$bs.DesignedCapacity; full=[double]$bf.FullChargedCapacity; cycles=[int]$bc.CycleCount; pct=[int]$wb.EstimatedChargeRemaining; online=[bool]$bst.PowerOnline; charging=[bool]$bst.Charging; model=[string]$bs.DeviceName }
$r.net = @(Get-NetAdapter -Physical | ForEach-Object { @{ name=[string]$_.InterfaceDescription; alias=[string]$_.Name; up=($_.Status -eq 'Up'); speed=[double]$_.ReceiveLinkSpeed; medium=[int]$_.NdisPhysicalMedium; media=[string]$_.PhysicalMediaType } })
$r.thermal = @()
if ($r.isAdmin) { $r.thermal = @(Get-CimInstance -Namespace root/wmi MSAcpi_ThermalZoneTemperature | ForEach-Object { [math]::Round(($_.CurrentTemperature/10)-273.15,1) }) }
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public class IicDisp {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 public struct DEVMODE { [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName; public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra; public int dmFields; public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput; public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName; public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight; public int dmDisplayFlags; public int dmDisplayFrequency; public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight; }
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 public struct DISPLAY_DEVICE { public int cb; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string DeviceName; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceString; public int StateFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceID; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceKey; }
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string name, int mode, ref DEVMODE dm);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool EnumDisplayDevicesW(string dev, uint i, ref DISPLAY_DEVICE dd, uint flags);
 public static List<string> Scan() {
  var res = new List<string>();
  for (uint i = 0; i < 16; i++) {
   var dd = new DISPLAY_DEVICE(); dd.cb = Marshal.SizeOf(dd);
   if (!EnumDisplayDevicesW(null, i, ref dd, 0)) break;
   if ((dd.StateFlags & 1) == 0) continue;
   var mon = new DISPLAY_DEVICE(); mon.cb = Marshal.SizeOf(mon);
   string monId = EnumDisplayDevicesW(dd.DeviceName, 0, ref mon, 1) ? mon.DeviceID : "";
   var cur = new DEVMODE(); cur.dmSize = (short)Marshal.SizeOf(cur);
   EnumDisplaySettingsW(dd.DeviceName, -1, ref cur);
   int maxSame = 0, maxAny = 0, maxW = 0, maxH = 0;
   for (int j = 0; j < 5000; j++) {
    var m = new DEVMODE(); m.dmSize = (short)Marshal.SizeOf(m);
    if (!EnumDisplaySettingsW(dd.DeviceName, j, ref m)) break;
    if (m.dmDisplayFrequency > maxAny) maxAny = m.dmDisplayFrequency;
    if (m.dmPelsWidth == cur.dmPelsWidth && m.dmPelsHeight == cur.dmPelsHeight && m.dmDisplayFrequency > maxSame) maxSame = m.dmDisplayFrequency;
    if ((long)m.dmPelsWidth * m.dmPelsHeight > (long)maxW * maxH) { maxW = m.dmPelsWidth; maxH = m.dmPelsHeight; }
   }
   res.Add(dd.DeviceName + "|" + dd.DeviceString + "|" + cur.dmPelsWidth + "|" + cur.dmPelsHeight + "|" + cur.dmDisplayFrequency + "|" + maxSame + "|" + maxAny + "|" + maxW + "|" + maxH + "|" + ((dd.StateFlags & 4) != 0 ? 1 : 0) + "|" + monId);
  }
  return res;
 }
}
"@
$r.modes = @([IicDisp]::Scan() | ForEach-Object { $p = $_.Split('|'); @{ dev=$p[0]; adapter=$p[1]; w=[int]$p[2]; h=[int]$p[3]; hz=[int]$p[4]; maxHz=[int]$p[5]; maxHzAny=[int]$p[6]; nativeW=[int]$p[7]; nativeH=[int]$p[8]; primary=($p[9] -eq '1'); monId=$p[10] } })
$r | ConvertTo-Json -Depth 5 -Compress
`;

const gb = (b) => Math.round((b / 1073741824) * 10) / 10;
const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

function checkInternet() {
  return new Promise((resolve) => {
    const t0 = Date.now();
    // Same endpoint Windows itself uses to decide "connected to the internet".
    const req = http.get('http://www.msftconnecttest.com/connecttest.txt', { timeout: 5000 }, (res) => {
      res.resume();
      res.on('end', () => resolve({ online: res.statusCode === 200, latencyMs: Date.now() - t0 }));
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ online: false });
    });
    req.on('error', () => resolve({ online: false }));
  });
}

// NVIDIA drivers ship nvidia-smi, which gives GPU temperatures without admin rights.
function nvidiaTemps() {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=name,temperature.gpu', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 8000 }, (err, out) => {
      if (err) return resolve([]);
      resolve(
        String(out)
          .trim()
          .split(/\r?\n/)
          .map((l) => l.split(',').map((x) => x.trim()))
          .filter(([n, t]) => n && !Number.isNaN(Number(t)))
          .map(([name, t]) => ({ name, tempC: Number(t) }))
      );
    });
  });
}

// "\\?\DISPLAY#ACR0699#5&1c2aee44&0&UID4352#{...}" → "display\acr0699\5&1c2aee44&0&uid4352"
function monitorKey(devId) {
  const parts = String(devId || '').replace(/^\\\\\?\\/, '').split('#');
  return parts.length >= 3 ? `${parts[0]}\\${parts[1]}\\${parts[2]}`.toLowerCase() : '';
}

async function collectSystemInfo() {
  const [win, internet, nvTemps] = await Promise.all([runPSJson(WIN_SCRIPT, { timeoutMs: 120000 }), checkInternet(), nvidiaTemps()]);
  const w = win || {};
  const cs = w.cs || {};
  const bat = w.battery || {};

  const isLaptop = (w.chassis || []).some((c) => LAPTOP_CHASSIS.includes(c)) || cs.pcType === 2 || !!bat.has;

  // ---- CPU
  const cpuName = (w.cpu?.name || 'Unknown CPU')
    .replace(/\(R\)|\(TM\)|™|®/gi, '')
    .replace(/ CPU @ .*$| @ .*$/i, '')
    .replace(/ with Radeon.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const mobileSuffix = /\d{4,5}(U|H|HS|HX|HK|G|GE|M|MQ|T|Y)\b/i.test(cpuName) || /Ryzen (AI|Z)/i.test(cpuName);
  const cpuInfo = {
    name: cpuName,
    vendor: /intel/i.test(w.cpu?.maker || cpuName) ? 'Intel' : /amd/i.test(w.cpu?.maker || cpuName) ? 'AMD' : w.cpu?.maker || '',
    cores: w.cpu?.cores || null,
    threads: w.cpu?.threads || null,
    baseGHz: w.cpu?.base ? w.cpu.base / 1000 : null,
    socket: w.cpu?.socket || '',
    // Overclockable: Intel K/KF/KS chips, all desktop Ryzen.
    unlocked: /\d{4,5}K[FS]?\b/i.test(cpuName) || (/Ryzen/i.test(cpuName) && !mobileSuffix),
    virtualization: w.cpu?.virt ?? null,
  };

  // ---- RAM
  const sticks = arr(w.mem)
    .filter((s) => s.cap > 0)
    .map((s) => ({
      sizeGB: gb(s.cap),
      ratedMHz: s.rated || null,
      runningMHz: s.conf || s.rated || null,
      maker: (s.mfr || '').trim(),
      part: (s.part || '').trim(),
      slot: s.slot,
      type: MEM_TYPES[s.type] || '',
      formFactor: s.ff === 12 ? 'SODIMM' : s.ff === 8 ? 'DIMM' : '',
    }));
  const ram = {
    totalGB: gb(cs.totalMem || 0),
    installedGB: Math.round(sticks.reduce((a, s) => a + s.sizeGB, 0)) || Math.round(gb(cs.totalMem || 0)),
    sticks,
    slots: w.memSlots || null,
    type: sticks[0]?.type || '',
    singleStick: sticks.length === 1,
    mixed: new Set(sticks.map((s) => `${s.sizeGB}-${s.ratedMHz}`)).size > 1,
  };

  // ---- GPU
  const gpus = arr(w.gpus)
    .filter((g) => g.name && !FAKE_ADAPTER.test(`${g.vendor} ${g.name}`))
    .map((g) => {
      const name = g.name.replace(/\(R\)|\(TM\)/gi, '').replace(/\s+/g, ' ').trim();
      const discrete = /nvidia|geforce|quadro|rtx|radeon rx|radeon pro|arc a\d|arc b\d/i.test(name);
      // Registry value is the real VRAM; WMI's AdapterRAM caps out at 4 GB.
      const bytes = g.qw || g.ram || 0;
      const t = nvTemps.find((x) => name.toLowerCase().includes(x.name.toLowerCase().replace(/nvidia\s*/, '')));
      return {
        name,
        vendor: g.vendor,
        vramGB: bytes ? Math.round((bytes / 1073741824) * 10) / 10 : null,
        discrete,
        driver: g.driver || null,
        tempC: t?.tempC ?? null,
      };
    })
    .sort((a, b) => Number(b.discrete) - Number(a.discrete) || (b.vramGB || 0) - (a.vramGB || 0));

  // ---- Displays
  const monitors = arr(w.monitors);
  const displays = arr(w.modes)
    .filter((m) => m.w)
    .map((m) => {
      const key = monitorKey(m.monId);
      const mon = key ? monitors.find((x) => (x.inst || '').toLowerCase().startsWith(key)) : null;
      const monName = (mon?.name || '').replace(/[\u0000-\u001f]/g, '').trim();
      // Internal panel: output technology "internal" (0x80000000), LVDS (6), embedded DP (11) or UDI (13).
      const tech = mon?.tech;
      const builtin = tech === -2147483648 || tech === 2147483648 || tech === 6 || tech === 11 || tech === 13;
      const connection = builtin ? 'INTERNAL' : { 0: 'VGA', 4: 'DVI', 5: 'HDMI', 10: 'DisplayPort' }[tech] || '';
      return {
        name: monName, // empty = shown as "Built-in screen" / "External monitor" in the UI language
        builtin,
        connection,
        width: m.w,
        height: m.h,
        nativeWidth: m.nativeW || m.w,
        nativeHeight: m.nativeH || m.h,
        hz: m.hz,
        maxHz: Math.max(m.maxHz || 0, m.hz || 0),
        maxHzAnyRes: m.maxHzAny || null,
        adapter: m.adapter || null,
        year: mon?.year || null,
        sizeInch: mon?.w && mon?.h ? Math.round((Math.sqrt(mon.w ** 2 + mon.h ** 2) / 2.54) * 10) / 10 : null,
        main: !!m.primary,
      };
    });

  // ---- Storage
  const disks = arr(w.disks).map((d) => {
    const bus = d.bus || '';
    const usb = /usb/i.test(bus);
    const kind = usb ? 'USB drive'
      : /nvme/i.test(bus) ? 'NVMe SSD'
      : d.media === 'SSD' ? 'SATA SSD'
      : d.media === 'HDD' ? 'Hard drive (HDD)'
      : 'Unknown';
    return {
      name: (d.name || 'Drive').trim(),
      kind,
      sizeGB: Math.round((d.size || 0) / 1e9),
      usb,
      smart: d.status === 'OK' ? 'Ok' : d.status || '',
      health: d.health || null,
      powerOnHours: d.poh ?? null,
      wearPct: d.wear ?? null,
      tempC: d.temp || null,
      readErrors: d.readUnc ?? null,
      writeErrors: d.writeUnc ?? null,
      hasCounters: !!d.hasCounters,
      firmware: d.fw || '',
      isBoot: w.bootDisk != null && w.bootDisk !== '' && String(w.bootDisk) === String(d.id),
    };
  });
  const volumes = arr(w.volumes)
    .filter((v) => v.size > 0)
    .map((v) => ({ mount: v.mount, sizeGB: Math.round(v.size / 1e9), freeGB: Math.round(v.free / 1e9), usedPct: Math.round((1 - v.free / v.size) * 100) }));

  // ---- Battery (capacities are in mWh)
  const battery = bat.has
    ? {
        has: true,
        designedWh: bat.design ? Math.round(bat.design / 100) / 10 : null,
        maxWh: bat.full ? Math.round(bat.full / 100) / 10 : null,
        healthPct: bat.design && bat.full ? Math.min(100, Math.round((bat.full / bat.design) * 100)) : null,
        cycles: bat.cycles || null,
        percent: bat.pct ?? null,
        charging: !!bat.charging,
        plugged: !!bat.online,
        model: bat.model || '',
      }
    : { has: false };

  // ---- Windows
  const lic = w.license || {};
  const kmsMachine = (lic.kms || '').trim();
  const caption = w.os?.caption || 'Windows';
  const now = Date.now();
  const winInfo = {
    name: caption,
    build: w.os?.build || '',
    arch: w.os?.arch || '',
    installDate: w.os?.installDate || null,
    installedDaysAgo: w.os?.installDate ? Math.floor((now - Date.parse(w.os.installDate)) / 86400000) : null,
    uptimeHours: w.os?.lastBoot ? Math.round((now - Date.parse(w.os.lastBoot)) / 3600000) : null,
    activated: lic.found ? lic.status === 1 : null,
    channel: lic.channel || '',
    // Home/Pro activated through a volume-licence (KMS) server, or a localhost KMS, is the
    // fingerprint of pirate activators. Real KMS is only normal for company Enterprise/Education PCs.
    sketchyActivation:
      (/VOLUME_KMSCLIENT/i.test(lic.desc || '') && /home|pro/i.test(caption) && !/enterprise|education/i.test(caption)) ||
      /^(127\.|localhost|0\.0\.0\.0)/i.test(kmsMachine),
  };

  // ---- Network (NdisPhysicalMedium 9 = Wi-Fi, 14 = Ethernet)
  const adapters = arr(w.net).filter((n) => !/(bluetooth|virtual|vpn|wireguard|tap-|wintun|hyper-v|vmware|virtualbox)/i.test(n.name));
  const isWifi = (n) => n.medium === 9 || /802\.11|wi-?fi|wireless|wlan/i.test(`${n.media} ${n.name}`);
  const network = {
    wifi: adapters.some(isWifi),
    ethernet: adapters.some((n) => !isWifi(n) && (n.medium === 14 || /802\.3|ethernet|gbe/i.test(`${n.media} ${n.name}`))),
    adapters: adapters.map((n) => ({ name: n.name, wifi: isWifi(n), up: !!n.up, speedMbps: n.speed ? Math.round(n.speed / 1e6) : 0 })),
    ...internet,
  };

  const model = `${cs.maker || ''} ${cs.model || ''}`;
  return {
    isAdmin: !!w.isAdmin,
    psOk: !!win,
    system: {
      maker: cs.maker || '',
      model: cs.model || '',
      isLaptop,
      virtual: /virtual|vmware|kvm|qemu|hyper-v|parallels|xen/i.test(model),
      board: w.board || null,
      bios: w.bios || null,
    },
    cpu: cpuInfo,
    ram,
    gpus,
    displays,
    disks,
    volumes,
    battery,
    windows: winInfo,
    network,
    temps: { cpuC: w.thermal && arr(w.thermal).length ? Math.max(...arr(w.thermal)) : null },
  };
}

const USB_SCRIPT = String.raw`
$ErrorActionPreference='SilentlyContinue'
@(Get-CimInstance Win32_PnPEntity -Filter "PNPDeviceID LIKE 'USB%' OR PNPDeviceID LIKE 'USBSTOR%'" | Where-Object { $_.Present -ne $false } | ForEach-Object { @{ id=[string]$_.PNPDeviceID; name=[string]$_.Name } }) | ConvertTo-Json -Compress
`;

async function listUsb() {
  const list = arr(await runPSJson(USB_SCRIPT, { timeoutMs: 15000 }));
  return list.filter((d) => d.name && !/hub|root|host controller|composite/i.test(d.name));
}

async function gpuTemps() {
  return nvidiaTemps();
}

// Live battery reading for the runtime test. Rates and capacities are in mW / mWh.
const BATTERY_SCRIPT = String.raw`
$ErrorActionPreference='SilentlyContinue'
$s = Get-WmiObject -Namespace 'root\wmi' -Class BatteryStatus | Select-Object -First 1
$f = Get-WmiObject -Namespace 'root\wmi' -Class BatteryFullChargedCapacity | Select-Object -First 1
$b = Get-CimInstance Win32_Battery | Select-Object -First 1
@{ online=[bool]$s.PowerOnline; charging=[bool]$s.Charging; discharging=[bool]$s.Discharging; rate=[double]$s.DischargeRate; remaining=[double]$s.RemainingCapacity; full=[double]$f.FullChargedCapacity; pct=[int]$b.EstimatedChargeRemaining; has=($s -ne $null -or $b -ne $null) } | ConvertTo-Json -Compress
`;

async function batteryNow() {
  return (await runPSJson(BATTERY_SCRIPT, { timeoutMs: 15000 })) || { has: false };
}

module.exports = { collectSystemInfo, listUsb, gpuTemps, batteryNow };
