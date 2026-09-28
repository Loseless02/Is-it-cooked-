<p align="center">
  <img src="src/renderer/assets/icon.png" width="120" alt="Is It Cooked? logo" />
</p>

<h1 align="center">Is It Cooked? 🍳</h1>

<p align="center">
  <b>The used-PC checker for people who don't speak "nerd".</b><br/>
  Buying a second-hand PC? Tell it what you need the PC for, let it cook for a few minutes,<br/>
  and get a plain-English verdict: bargain, or burnt mess?
</p>

<p align="center">
  <a href="https://github.com/Loseless02/Is-it-cooked-/releases/latest"><b>⬇️ Download the latest release</b></a>
</p>

![Welcome screen](docs/screenshots/welcome.png)

## Why?

When you buy a used PC you usually get 10 minutes with it at the seller's place. Benchmark tools spit out numbers
nobody understands. **Is It Cooked?** runs every important test in one go and tells you, in normal words:

- 🍽️ **Is it good for what I need?** Gaming, school, video editing, local AI and more
- 🚩 **What's wrong with it?** Overheating, dying drive, worn battery, fake graphics card…
- 💸 **What can I haggle about?** Every problem comes with a rough fix cost
- 🗣️ **What should I ask the seller?** A ready-made question list

## How it works

| 1. Order | 2. Cook | 3. Taste test | 4. Verdict |
|---|---|---|---|
| Pick what the PC is for, and optionally type in what the listing claimed | Automatic tests: **Quick taste** (~2 min) or **Full inspection** (~5 min, extra deep tests) | Guided hands-on checks + a physical "sniff test" | Overall score (Condition + Power), per-use verdicts, red flags, statistics, report |

| Pick your use | The GPU "egg-frying" test |
|---|---|
| ![Pick purposes](docs/screenshots/pick.png) | ![GPU test](docs/screenshots/gpu-test.png) |

| The Oven Test (stress & heat) | The verdict |
|---|---|
| ![Oven test](docs/screenshots/oven-test.png) | ![Verdict](docs/screenshots/verdict.png) |

## What it checks

**Automatic**

| Part | What we look at |
|---|---|
| 🧠 CPU | Single- and multi-core speed, and **stability**: it verifies every calculation, so a PC that makes math errors (unstable overclock, dying CPU) gets caught |
| 🌡️ Cooling | "The Oven Test": all cores at 100%. If the CPU slows itself down from heat, the cooling is cooked |
| 🎨 Graphics | Live 3D benchmark (FPS, 1% lows, frame times, stutter), GPU temperature, and a **fake / underperforming card check**. Weak GPUs are tested at a lower resolution so the test doesn't crawl |
| 🧮 RAM | Pattern test for memory errors, mismatched sticks, single-channel setups, RAM running below its rated speed |
| 💾 Storage | Drive health, wear and power-on hours (admin), write speed, small-file responsiveness, Windows on a slow hard drive |
| 🖥️ Screen | Real refresh rate, "your 144 Hz screen is set to 60 Hz", wrong resolution |
| 🔋 Battery | Health vs. original capacity, charge cycles |
| 🪟 Windows | Activation, cracked-license detection, install date |
| 📶 Network | Wi-Fi adapter present, internet connection |
| 🕵️ Listing check | Compares what the ad said (CPU, GPU, RAM, storage) with what's actually inside |
| ⛏️ Background | Flags crypto miners running on the machine |
| 🐌 Slowness | Notices when the PC struggles just to run the test, and tells you |

**Full inspection only (deep tests)**

| Test | What it catches |
|---|---|
| 🧊 Graphics memory test | Fills up to 2 GB of video memory, reads it all back twice. Catches worn-out and ex-mining cards |
| 💾 2 GB sustained write + read-back | SSDs whose speed collapses once their cache fills, and drives that silently corrupt data |
| 🧮 6-pattern RAM test | More patterns, more memory checked |
| 🔥 2-minute oven test | Overheating that only shows up after a few minutes |
| 🎨 30-second graphics test | Heat slowdown and stutter over time |

**Hands-on (guided)**: dead pixels, every keyboard key, touchpad, speakers (left/right + bass sweep), microphone, webcam, USB ports, and on laptops a **real battery runtime test** (measures actual power draw unplugged) plus a charging port check.

**Sniff test (your eyes, ears and nose)**: burnt smell, swollen battery, BIOS/company locks, fan noise, hinges, case damage, serial sticker and more.

**Before cooking** the app lists heavy apps running in the background (browsers, games, launchers…) and lets you close them with one click so the results are accurate.

## The verdict

Two scores, because "is anything broken?" and "is it any good?" are different questions:

- **🩺 Condition (0–100):** is anything broken, worn out or lying? Starts at 100, every problem costs points, serious ones cap it.
- **⚡ Power (0–100):** how capable the hardware is today. About 30 for a 2014 office laptop, 55 for a 2020 gaming laptop, 90+ for a current gaming desktop.

The **Overall score** mixes both (55% condition, 45% power), so a perfectly healthy but ancient PC can't look "fresh":

| Overall | Doneness | Meaning |
|---|---|---|
| 90–100 | 🥗 Fresh | Nope, not cooked |
| 75–89 | Lightly toasted | A few small things |
| 60–74 | Medium | Read the red flags before paying full price |
| 40–59 | Well done | Real problems, haggle hard or walk away |
| 20–39 | Cooked | Walk away (politely) |
| 0–19 | Burnt 💀 | Not even as a doorstop |

Healthy but slow PCs get their own verdict: **"Not broken. Just old. 👴"** or **"It's a potato. 🥔"**.

Each use case you picked gets its own rating: **Chef's kiss · Good to eat · Undercooked · Not on the menu**.

### The numbers

![The numbers](docs/screenshots/numbers.png)

Every result screen has a **📊 The numbers** section: your CPU, graphics and drive compared against well-known PCs, plus every measurement with charts (work per second during the oven test, FPS over time, drive speed per chunk) and how long each test took compared to a normal PC.

### Exports

- **📄 Save report:** a clean HTML page to show the seller
- **🧾 Export analytics log:** a detailed JSON log for nerds (or an AI): full specs, every raw result, all findings with their penalties, and a timestamped timeline of the whole session including the time between steps

## Download & run

Two versions on the [releases page](https://github.com/Loseless02/Is-it-cooked-/releases/latest):

| File | Best for |
|---|---|
| `IsItCooked-x.y.z-portable.exe` | One file, nothing to unzip. Takes 10–15 s to unpack each launch (longer on old PCs with a hard drive) |
| `IsItCooked-x.y.z-win-x64.zip` | **Old or slow PCs.** Unzip once, then run `Is It Cooked.exe`: starts in seconds |

1. Put it on a USB stick and run it on the PC you want to buy (no install needed)
2. Say **yes** to the admin prompt: that unlocks drive health and temperature checks

> **100% virus-free, no tracking, open source.** Windows may still say "Unknown publisher" or
> "Windows protected your PC", because the app isn't signed with a paid certificate. That warning is
> about the missing certificate, not about what's inside. Click **More info → Run anyway**, or build it
> yourself from source (below).

**Requirements:** Windows 10 or 11, 64-bit.

## Build from source

```bash
git clone https://github.com/Loseless02/Is-it-cooked-.git
cd Is-it-cooked-
npm install
npm start          # run in development
npm run dist       # build the portable exe and the zip into dist/
```

Requires [Node.js](https://nodejs.org/) 20 or newer.

## Project layout

```
main.js, preload.js        Electron shell + the small, safe API the UI can call
src/main/
  system.js                hardware scan (a single PowerShell script, no extra processes)
  bench.js, workers/       CPU, stress, RAM and disk tests
  apps.js                  background-app detection and closing
  ps.js                    PowerShell helpers
src/renderer/
  js/app.js                screens and flow
  js/gpuBench.js           WebGL egg-frying benchmark, refresh-rate measurement
  js/handsOn.js            interactive tests and the sniff-test checklist
  js/analyze.js            turns results into findings and the score
  js/profiles.js           use cases and their requirements
  js/gpuTiers.js           GPU performance tiers and FPS estimates
  js/stats.js              "The numbers": comparisons, charts, detailed stats
  js/copy.js               all the jokes
```

## Limitations (honest ones)

- **Fan speed** can't be read on most Windows PCs without special drivers. Cooling is judged by whether the CPU throttles under load, which is what bad fans actually cause.
- **Temperatures and drive wear** need admin rights, and some hardware doesn't report them at all.
- **Scores and FPS estimates are ballpark.** CPU scores are scaled to roughly match Cinebench R23; game FPS is estimated from the graphics card's tier.
- It's a quick health check, not a lab. Use your eyes too: the sniff test exists for a reason.

## Contributing

Issues and pull requests are welcome. Especially useful:

- New GPUs for the tier list in `src/renderer/js/gpuTiers.js`
- Calibration results from other hardware (CPU scores, egg-frying FPS)
- More recognizable background apps in `src/main/apps.js`
- Better jokes in `src/renderer/js/copy.js` 🍳

## Security

See [SECURITY.md](SECURITY.md) for how to report vulnerabilities and what the app does (and doesn't do) on your system.

## License

[MIT](LICENSE) © Loseless02
