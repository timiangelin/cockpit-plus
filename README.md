<img src="apps/id7_cockpit_plus/icon.png" width="76" align="right" alt="Cockpit+">

# Cockpit+ for BMW iDrive 7 (`id7_cockpit_plus`)

**FullView navigation & digital cockpit suite for BMW iDrive 7 (MGU / KOMBI4 digital cluster + HUD)**

> [!NOTE]
> **Real-Vehicle Verified (`v0.9.22`)**: Transparency-feathered FullView map projection, OEM-style Center Small Map (`0x100` map + Cockpit+ right BC widgets), zoomed Pure Stock mode, GPU-accelerated speedometer (sport fonts + optional speed offset), hardware-verified `0x40` BC stalk detection (100% immune to flash-to-pass high-beam and turn signals), adaptive BEV/PHEV/ICE & anti-blackbox protection, and English UI (default) with optional `zh-CN` / `zh-TW` localization have been verified on **BMW iDrive 7 (MGU + KOMBI4 + CarPlay)**. Always back up your configuration and **never uninstall `mgu-store` or `mgu-deploy`**.

**Cockpit+** is an open-source, read-only UDS **BMW iDrive 7 (MGU / KOMBI4 + HUD)** FullView navigation and digital cockpit suite packaged for **MGU Store (Releases feed)**. Adding **`Hyperionism/idrive7-cockpit-plus`** delivers `1632px` CarPlay / Android Auto cluster projection alongside calibrated KOMBI4 & HUD widgets.

### Key Features

- **Three Streamlined Map Modes** (single unified selector, no redundant slot toggle):
  1. **`FullView Map (fullview_dials`, default)**: Uses `cluster-render 2.9.11`'s **transparency-first analytic KOMBI4 bezel SDF shader** for smooth, natural dial blending and gentle bottom clearance, with preset and custom **`28..160 px`** feather widths, auto-enabling the GPU speedometer, right-wing BC cards, turn card, ETA pill, and outer vitals.
  2. **`Center Small Map (center_panel)`**: Unhosts the map cleanly to BMW's native `0x100` trapezoid slot with the native OEM digital speed readout while keeping **Cockpit+'s self-drawn right BC cards, top turn card, bottom ETA pill, and outer vitals** active on `0x203`.
  3. **`Pure Stock Map (native)`**: Releases `panel 0x203` completely for genuine stock `0x100` map (with `waze-on-cluster 2.9.8`'s ~1.33x centered zoom crop) and stock `0x200` BC card, while HUD (`0x323`) remains active.
- **GPU-Accelerated Speedometer**:
  - Uses `cluster-render`'s native GPU text layer (4-byte aligned R8 glyph atlas) + event-driven `statusCarSpeed2` updates for crisp, low-latency speed readouts.
  - Configurable **Sport Italic / Sport Bold / OEM** fonts, **4 size scales**, and optional **speed display offset compensation** (OEM curve or manual ±km/h).
- **Rock-Solid Right-Wing BC Widget**:
  - Media card (album art & continuous lyrics), trip/powertrain, 4-wheel TPMS with smart anomaly alerts, and PHEV charging finish prognosis.
  - Strict hardware-verified **bit `0x40` (64)** BC stalk edge detection completely eliminates false triggers from flash-to-pass (`0x04`), turn indicators, steady high beam, HBA, and long-press trip resets, paired with a 5-second anti-flicker hold for transient CarPlay voice/packet drops.
- **Customizable Glass Plates, Sizing & Position Studio**:
  - Multiple translucent glass / minimal backdrop plate styles across all widgets; independent turn-card text and backdrop toggles; scalable ETA and turn cards; in-car **Widget Position Studio (`LAYOUT_POS`, `2 / 10 / 30 px`)**.
- **Adaptive Vehicle & Anti-Blackbox Protection**:
  - Auto-detects **BEV / PHEV / ICE** and cluster variants (including coded M-cluster) to protect `GEAR_WIN` automatically, alongside oil/coolant temps, `D1–D8` gear, HVAC-colored cabin temp, read-only DSC brake/regen bar, and 12V/HV SoC.
- **HUD (`0x323`) & Apple Maps Pure Map-Only Mode**:
  - CJK street & highway exit banner, lead-car headway, 3-line vitals, vector HUD navigation that yields on OEM junction mini-maps, and pure map-only Apple Maps routing without duplicate grey cards.

### Components

| Component | Kind | Version | Purpose |
| :--- | :--- | :--- | :--- |
| **`cluster-render`** | Tool | `2.9.9` | RAMSES 19 + Dcsm2 cluster/HUD compositor with `1632x720`, `host_layers`, native GPU text layers & transparency-feathered KOMBI4 bezel SDF shader |
| **`waze-on-cluster`** | Tool | `2.9.5` | FullView CarPlay / AA H.264 decoder (`1632x720`, `--safe 840x570+396+40`, standby keep-alive, centered `0x100` zoom crop) + HUD projection |
| **`robertn_waze_cluster`** | App | `0.6.17` | *Maps on Cluster* iDrive UI (recognizes `1632x720` FullView patching) |
| **`mgu-render`** | Tool *(optional)* | `0.6.26` | 60 fps OpenGL ES 2 GPU renderer daemon (from `robertnisipeanu/mgu-store`) |
| **`cockpit-fullview`** | Tool | `1.2.0` | Reversibly repairs conflicting `cluster-render.local.conf` overrides, disables overlapping native C++ pods and keeps the map picture sharp (hardware VPP scaling on, permanent 4x4 packing off) |
| **`id7_cockpit_plus`** | App | `0.9.23` | **Cockpit+**: alpha-feathered FullView, OEM-style `0x100` Center Small Map + BC cards, GPU speedometer + offset, `0x40` BC cycling, adaptive vehicle/anti-blackbox, English UI (optional `zh-CN`/`zh-TW`), HUD nav & Position Studio |

### Install via MGU Store (Releases Feed)

1. Connect the head unit to Wi-Fi / hotspot and open **MGU Store → Sources**.
2. Add a **Releases** source:
   ```text
   Hyperionism/idrive7-cockpit-plus
   ```
3. Install **`Cockpit+` (`id7_cockpit_plus`)** (auto-resolves `cluster-render`, `waze-on-cluster`, and `cockpit-fullview`) and **`Maps on cluster` (`robertn_waze_cluster`)**.
4. Reboot iDrive once (hold the volume knob for ~30 seconds).

### Display Language

The whole interface (iDrive menus, cluster widgets, HUD) is **English by default**. Simplified / Traditional Chinese remain available as optional languages under **Cockpit+ → General → Display language**. To build a package with a different default language, pass `--language` (e.g. `--language zh-CN`) to `build.py` or `release/build_catalog.js`.

See [`docs/GITHUB_SETUP.md`](docs/GITHUB_SETUP.md) for the full GitHub cloud build & MGU Store install guide.

### Local Build & Test

```sh
# 1. Build the package with the stub SDK
python3 vendor/cauliflowermossgrape-idrive7-apps/kit/tools/build.py --app-root . --stub-sdk id7_cockpit_plus

# 2. Run all unit tests (34 core + 9 companion tool / locale / Schema 2 catalog)
REQUIRE_DIST=1 node test/run_tests.js
node test/fullview_companion_test.js

# 3. Start the local desktop preview bench
npm run bench
```

---

## Credits & License

- Built upon [`chyiz/idrive7-cluster-plus`](https://github.com/chyiz/idrive7-cluster-plus), [`cauliflowermossgrape/idrive7-apps`](https://github.com/cauliflowermossgrape/idrive7-apps), and [`robertnisipeanu/idrive-apps`](https://github.com/robertnisipeanu/idrive-apps).
- `id7_cockpit_plus`, `waze-on-cluster`, `robertn_waze_cluster`: **GPL-3.0-only / GPL-3.0-or-later**
- `cluster-render` client/protocol/kit: **MPL-2.0**; service: **GPL-3.0-or-later**
