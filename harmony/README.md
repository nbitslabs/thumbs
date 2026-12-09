# Thumbs Harmony

Thumbs Harmony is a computer-side [MCP](https://modelcontextprotocol.io) (Model Context Protocol) server for **Huawei phones running HarmonyOS 5+ (HarmonyOS NEXT)**. It lets AI agents such as Claude Code, Codex, and Hermes see your phone screen and operate apps over Huawei's `hdc` tool using USB or Wi-Fi.

HarmonyOS 5+ cannot install Android APKs or third-party accessibility services, so Thumbs Harmony runs on your computer instead. It is especially useful for travelers and residents in China who want an AI assistant to help read and navigate Chinese-only apps — including WeChat, Meituan, Dianping, Taobao, Xiaohongshu, Ctrip, Baidu Maps, and Xianyu — while keeping you in control of payments, orders, and messages.

> **Using HarmonyOS 4 or earlier?** Those phones may still be able to run the standard Android APK in the [root README](../README.md) instead.

> [!IMPORTANT]
> **Before you start:**
> - **Log in to banking, Alipay, WeChat, and Xiaohongshu first.** Apps with strict anti-abuse checks (Chinese banking apps, Alipay, Xiaohongshu) can refuse new sign-ins while Developer mode is on. Sign in first, or turn Developer mode off temporarily whenever you need to log in.
> - **Your AI provider sees your screen.** Screenshots and UI text read by an agent are sent to whichever AI model you connect (such as Claude or Codex). Tapping and typing are blocked on detected PIN, password, and payment-code screens, but screenshots and screen reads can still capture whatever is visible unless HarmonyOS hides it. Stop the server or pause debugging before viewing sensitive screens.
> - **Using a VPN in mainland China?** Full-tunnel VPNs needed to reach Claude or Codex usually block local Wi-Fi debugging — **use a USB data cable** (Step 2A) for reliable setup.

## Requirements

Setup uses a terminal (Terminal on macOS) and takes about 5 minutes:

- **Node.js 24 or newer.** Check with `node -v` (install from [nodejs.org](https://nodejs.org) if needed). Node 24 runs TypeScript directly with zero runtime dependencies — no `npm install` or build step is needed to run the server.
- **Huawei `hdc` (HarmonyOS Device Connector).** `hdc` is Huawei's command-line tool for talking to HarmonyOS phones:
  1. Download [Huawei DevEco Studio](https://developer.huawei.com/consumer/cn/deveco-studio/) or the HarmonyOS Command Line Tools *(Huawei's site is in Chinese — browser translation works well)*.
  2. Locate the `hdc` binary inside the installed SDK — on macOS it typically lives at `/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc` or `~/command-line-tools/sdk/default/openharmony/toolchains/hdc`.
  3. Verify with `hdc -v` (or set `export HDC_PATH=/absolute/path/to/hdc`). Thumbs Harmony also checks your `PATH` and standard Huawei SDK folders automatically.
- **Operating system.** Verified on **macOS** (Node 24, `hdc` 3.2.0c, HarmonyOS API 26). Core MCP tools and native-size JPEG screenshots use cross-platform Node APIs (Linux and Windows hosts are not yet hardware-verified). Three optional features require **macOS**: on-device OCR (`read_screen_text`, auto-compiled via Apple Vision — needs `xcode-select --install`), fallback image resizing (`/usr/bin/sips`), and the LaunchAgent helper (`tools/service.sh`).

## Quick Start

After turning on Developer Mode and USB debugging on your phone ([Phone Setup Guide](#phone-setup-guide)), plug in a USB data cable and run:

```sh
git clone https://github.com/nbitslabs/thumbs.git
cd thumbs/harmony
node src/cli.ts connect              # connects to your USB-connected Huawei phone
node src/cli.ts status               # staged health check (hdc, phone, screen, layout, screenshot)
node src/cli.ts keys create --name claude --scope navigate --expires 1d
node src/cli.ts serve
```

Prefer wireless debugging over trusted home Wi-Fi? Pass the `IP:port` shown on your phone instead:

```sh
node src/cli.ts connect 192.168.1.23:45678
```

`connect` saves your target (`usb`, a USB serial, or `IP:port`) to `<stateDir>/config.env` so `serve` reconnects automatically on startup. If your phone's wireless port changes after a reboot or Wi-Fi switch, run `node src/cli.ts connect <new-ip:port>` — a running server reloads the new address on its next reconnect without restarting.

## Phone Setup Guide

If your Huawei phone is in Chinese, follow the exact labels below — no Chinese typing is required. *(Tip: you can also switch your phone to English under **设置 → 系统 → 语言和输入法**.)*

### Bilingual Quick-Reference Table (in order of use)

| Chinese on screen | English meaning |
| --- | --- |
| **设置** | Settings |
| **关于手机** | About phone |
| **软件版本** | Software version |
| **开发者模式** | Developer mode |
| **确认重启并开启** | Confirm restart and enable |
| **系统** | System |
| **开发者选项** | Developer options |
| **USB调试** | USB debugging |
| **仅充电模式下允许ADB调试** | Allow debugging in charging-only mode |
| **传输文件** | File transfer (USB mode) |
| **无线调试** | Wireless debugging |
| **允许** | Allow |
| **是否信任此设备？** | Trust this device? |
| **始终信任** / **始终允许** | Always trust / Always allow |
| **清除受信任设备** | Clear trusted devices |
| **确认重启并关闭** | Confirm restart and disable |

### Step 1: Turn on Developer Mode (开发者模式)

You only need to do this once (~2 minutes):

1. Open **设置** (Settings).
2. Scroll to the bottom and tap **关于手机** (About phone). *(Or copy-paste **软件版本** into the Settings search bar.)*
3. Find **软件版本** (Software version) and tap it quickly **7 times**.
4. When the **开发者模式** (Developer mode) prompt appears, tap **确认重启并开启** (Confirm restart and enable) and enter your lock-screen PIN.
5. Wait for the phone to restart, then unlock it. *(A persistent "Developer mode" notice on screen is normal on HarmonyOS.)*

### Step 2A: Connect via USB Debugging (USB调试) — Recommended

**Why USB is recommended:** It works everywhere — including hotel, airport, and cafe Wi-Fi, and alongside China VPNs — never drops when ports change, and takes seconds to pair.

1. Open **设置 → 系统 → 开发者选项** (Settings → System → Developer options).
2. Turn **USB调试** (USB debugging) **on**.
3. Turn **仅充电模式下允许ADB调试** (Allow debugging in charging-only mode) **on** too. *(Without this switch, Huawei disables debugging whenever a USB-C cable defaults to charging mode — alternatively switch USB mode to **传输文件** / File transfer.)*
4. Plug the phone into your computer with a **USB data cable** (charge-only cables will not work) and keep the phone unlocked.
5. Run `node src/cli.ts connect` on your computer.
6. When **是否信任此设备？** (Trust this device?) appears on your phone, tap **始终信任** or **始终允许** (Always trust / Always allow). If `connect` returned an unauthorized error before you tapped it, run `node src/cli.ts connect` once more.

### Step 2B: Connect via Wireless Debugging (无线调试) — Cable-Free

**When to use Wireless:** Use this on a trusted home or office Wi-Fi where your computer and phone share the same local network. Avoid guest, hotel, or public Wi-Fi (they usually isolate devices) and full-tunnel VPNs that block local LAN traffic.

1. Connect both your computer and your Huawei phone to the same trusted Wi-Fi network.
2. Open **设置 → 系统 → 开发者选项** (Settings → System → Developer options).
3. Tap **无线调试** (Wireless debugging) and turn it **on**. Tap **允许** (Allow) if asked to allow debugging on this Wi-Fi.
4. Note the **IP address and port** shown on screen (for example `192.168.1.23:45678`).
5. Keep the phone unlocked and run `node src/cli.ts connect 192.168.1.23:45678` on your computer.
6. When **是否信任此设备？** (Trust this device?) appears, tap **始终信任** or **始终允许**. If `connect` timed out or returned unauthorized before you tapped it, re-run `node src/cli.ts connect 192.168.1.23:45678` (or toggle **无线调试** off and on if the prompt vanished).

### USB vs Wireless

| | USB Debugging (USB调试) | Wireless Debugging (无线调试) |
| --- | --- | --- |
| **Setup** | Plug in cable + `connect` | Same Wi-Fi + `connect <IP:port>` |
| **Reliability** | Highest (no Wi-Fi drops) | Depends on local Wi-Fi stability |
| **Travel / Hotel Wi-Fi / VPN** | Works everywhere | Often blocked by client isolation or VPNs |
| **Port changes after reboot** | None (reconnects automatically) | Port usually changes, so re-run `connect <new-IP:port>` |

### Turning It Off When Done

- **Pause debugging:** Open **设置 → 系统 → 开发者选项** and turn **USB调试** or **无线调试** off (no restart needed).
- **Revoke all approved computers:** In **开发者选项**, tap **清除受信任设备** (Clear trusted devices).
- **Turn off Developer mode:** Switch off the main **开发者选项** toggle and tap **确认重启并关闭** (Confirm restart and disable).

### Official Huawei Illustrated Guides

- [Wireless debugging on HarmonyOS 6–7 (with screenshots)](https://consumer.huawei.com/cn/support/content/zh-cn16077659/)
- [Turn Developer options on and off](https://consumer.huawei.com/cn/support/content/zh-cn02842747/)
- [Huawei Developer Guide: Running on a HarmonyOS device](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides-V5/ide-run-device-V5/)

## Connect Your AI Agent

`node src/cli.ts keys create` prints your token once (store it in `THUMBS_TOKEN` and never commit it) along with ready-to-paste client configs. Connect clients to `http://127.0.0.1:8765/mcp` on the same computer, or set `THUMBS_H_HOST` to your computer's Tailscale IP and use that Tailscale IP in your client URL. Never use the phone's wireless debugging IP as the MCP URL.

**Claude Code:**

```sh
export THUMBS_TOKEN="thumbs_…"
claude mcp add --transport http thumbs http://127.0.0.1:8765/mcp --header "Authorization: Bearer ${THUMBS_TOKEN}"
```

**Codex (`~/.codex/config.toml`):**

```toml
[mcp_servers.thumbs]
url = "http://127.0.0.1:8765/mcp"
http_headers = { "Authorization" = "Bearer ${THUMBS_TOKEN}" }
```

**Generic JSON (Hermes and other MCP clients):**

```json
{ "mcpServers": { "thumbs": { "type": "http", "url": "http://127.0.0.1:8765/mcp", "headers": { "Authorization": "Bearer ${THUMBS_TOKEN}" } } } }
```

List or revoke keys at any time with `node src/cli.ts keys list` and `node src/cli.ts keys revoke <KEY_ID>`.

## China App Allow-List

By default, `navigate` keys can only operate apps on your private allow-list (`<stateDir>/apps.json`, which starts with Huawei Settings only). A starter template with English and Chinese names lives in [`config-examples/apps.example.json`](config-examples/apps.example.json):

- **Settings (设置)** `com.huawei.hmos.settings` · **WeChat (微信)** `com.tencent.wechat` · **Meituan (美团)** `com.sankuai.hmeituan`
- **Dianping (大众点评)** `com.sankuai.dianping` · **Xiaohongshu (小红书)** `com.xingin.xhs_hos` · **Ctrip (携程)** `com.ctrip.harmonynext`
- **Taobao (淘宝)** `com.taobao.taobao4hmos` · **Baidu Maps (百度地图)** `com.baidu.hmmap` · **Xianyu (闲鱼)** `com.taobao.idlefish4ohos`

Manage the list locally (no phone connection needed) and reload a running server with `SIGHUP`, or copy `config-examples/apps.example.json` to `<stateDir>/apps.json` to enable all nine apps at once:

```sh
node src/cli.ts apps list
node src/cli.ts apps add --name Meituan --name 美团 --bundle com.sankuai.hmeituan
node src/cli.ts apps remove --bundle com.sankuai.hmeituan
kill -HUP <server-pid>     # reloads apps.json without restarting
```

## Key Scopes & Security Model

Every MCP request requires a 256-bit Bearer token (shown once on creation, stored only as a SHA-256 hash, revocable immediately). Choose one scope per agent:

- **`read`** — Observe only (screenshots, UI tree, OCR, device state, installed apps). Cannot tap, scroll, type, or launch apps.
- **`navigate` (recommended default)** — Safe browsing and drafting inside your allow-listed apps. Enforces five checks: phone awake and unlocked, foreground app on your allow-list, Developer Options protected, PIN/password/payment-code screens blocked, and risky buttons blocked (Send, Pay, Order, Book, Transfer, Delete, Call, Post, Uninstall, Reset, Log out, non-search Submit, and short, zero-length, or in-button swipes on those buttons) so the agent prepares drafts and you tap the final button yourself.
- **`trusted`** — For agents you explicitly trust to finish actions (MCP instructions still tell them to ask you before sending, ordering, paying, or deleting). Skips the app allow-list and risky-action block, while **still blocking** locked screens, detected PIN/password/payment-code screens, and Developer Options.

Additional protections built into the server:

- **Network & browser safety:** Accepts only loopback (`127.0.0.1`, `::1`) and Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) connections by default. Setting `THUMBS_H_ALLOW_ANY_NETWORK=true` opens other networks over **plain HTTP** — never expose it on an untrusted LAN or the public internet without an encrypted tunnel. Requests with an `Origin` header are always rejected (blocks browser DNS-rebinding), and 10 failed auth attempts rate-limit further failing attempts from that IP for 5 minutes (a valid 256-bit token still works and clears the counter).
- **Single-holder lease & audit log:** Only one key controls the phone at a time (default 90 s lease, and agents call `release_phone` when finished). Every call is recorded with phone addresses masked as `[phone]` and typed text/queries omitted — view recent entries with `node src/cli.ts audit --tail 20`.
- **Clipboard behavior during `type_text`:** HarmonyOS `uitest` uses the phone pasteboard to insert text. Thumbs saves and restores plain-text clipboards up to **32 KiB**. Non-text clipboards (such as images) or clipboards over 32 KiB cannot be restored, and typed text is cleared from the pasteboard immediately afterward so it is never left behind.

## Tools

All coordinates share one scaled screenshot grid (maximum 1568 px long edge) so points in a screenshot can be tapped directly. Control tools return an updated UI tree by default (`observe: "tree" | "screenshot" | "both" | "none"`).

| Tool | Scope | What it does |
| --- | --- | --- |
| `phone_status` | All | Check `hdc` link, lock/awake state, foreground app, and caller scope |
| `get_device_state` | All | Device model, Harmony API level, screen size, lock, battery, and coordinate grid |
| `screenshot` | All | Capture scaled JPEG screenshot matching the coordinate grid (`include_tree` optional) |
| `read_screen_text` | All | Local macOS Apple Vision OCR returning text lines and tappable bounds (`query`, `max_lines`) |
| `get_ui_tree` | All | Accessible `[eN] Type "text" {flags} @l,t,r,b` tree (`compact` default, or `detail: "full"`) |
| `find_elements` | All | Search UI elements by text, description, id, key, hint, or placeholder |
| `wait_for` | All | Poll until text appears or disappears (`gone: true`, up to 60 s) |
| `list_apps` | All | List installed app bundle names (optional substring `filter`) |
| `tap` | Control | Tap an element `ref`, visible `text`, or `x`/`y` coordinates |
| `swipe` | Control | Fast flick by `direction` or `x1,y1,x2,y2` (optional `ref` region and `duration_ms`) |
| `scroll` | Control | Scroll a list in content direction (`down`, `up`, `left`, `right`) and detect end-of-list |
| `type_text` | Control | Type into the focused field or target (`clear` replaces draft, `submit` presses Enter) |
| `press_key` | Control | Press `back` or `home` (optional `count`, always available to escape blocked screens) |
| `open_app` | Control | Launch an app by allow-listed name or bundle (trusted keys accept any bundle) |
| `release_phone` | Control | Release your active control lease immediately so another agent can act |

## Configuration & Running in the Background (macOS)

Settings are read in order: process environment > env file (`<stateDir>/config.env`, mode `0600`) > defaults.

| Variable | Default | Purpose |
| --- | --- | --- |
| `THUMBS_H_TARGET` | `usb` | `usb` (auto-detect single USB phone), `<serial>` (or `usb:<serial>`), or wireless `<ip>:<port>` (`PHONE_ADDR` accepts `usb`, `usb:<serial>`, or `<ip>:<port>`) |
| `HDC_PATH` | Auto-detected | Absolute path to `hdc` if not on `PATH` or in standard Huawei SDK folders |
| `THUMBS_H_STATE_DIR` | OS user state dir | Private state folder (`~/Library/Application Support/thumbs-harmony` on macOS, `$XDG_STATE_HOME/thumbs-harmony` or `~/.local/state/thumbs-harmony` elsewhere) |
| `THUMBS_H_ENV` | `<stateDir>/config.env` | Path to a custom `.env` file |
| `THUMBS_H_HOST` | `127.0.0.1` | Bind address (set to your Tailscale IP to reach the server from another device) |
| `THUMBS_H_PORT` | `8765` | HTTP port for `POST /mcp` |
| `THUMBS_H_ALLOW_ANY_NETWORK` | `false` | Set `true` to accept connections outside loopback and Tailscale (plain HTTP — use only on trusted networks) |
| `THUMBS_H_LEASE_SECONDS` | `90` | Single-holder control lease duration (`1`–`86400` seconds) |

To run Thumbs Harmony automatically in the background on macOS (`com.nbitslabs.thumbs-harmony`, logs in `~/Library/Logs/thumbs-harmony/serve.log`):

```sh
bash tools/service.sh install      # preview first with: bash tools/service.sh plist
bash tools/service.sh status
bash tools/service.sh restart
bash tools/service.sh uninstall
```

## Troubleshooting & Known Limitations

| Problem | Fix |
| --- | --- |
| `hdc not found` | Install Huawei DevEco Studio or Command Line Tools, add `hdc` to `PATH`, or set `HDC_PATH`. |
| USB phone not detected | Use a USB data cable (not charge-only), turn on both **USB调试** and **仅充电模式下允许ADB调试** (or switch USB mode to **传输文件**), and keep the phone unlocked. |
| Device `Unauthorized` or no prompt | Unlock the phone, toggle **USB调试** or **无线调试** off and on, run `node src/cli.ts connect`, tap **始终信任** or **始终允许**, then run `connect` once more. |
| Wireless link dropped / port changed | Check the current `IP:port` under **无线调试** and run `node src/cli.ts connect <new-IP:port>`. |
| Phone locked or screen asleep | Wake and unlock the phone yourself — agents cannot enter PINs or passwords by design. |
| Hotel, cafe, or VPN blocks Wi-Fi | Switch to a USB data cable (`node src/cli.ts connect usb`) or disable full-tunnel VPN local-LAN blocking. |
| Multiple USB devices connected | Run `hdc list targets`, then pick one with `node src/cli.ts connect <serial>` (or set `THUMBS_H_TARGET=<serial>` / `PHONE_ADDR=usb:<serial>`). |

**Known limitations:**

- **WeChat account safety:** Automated messaging on WeChat can trigger account restrictions. Keep `navigate` mode enabled so you review and tap Send yourself, and avoid automated bulk messaging.
- **Label-based risky-action & secret guards:** Guards rely on elements exposed in the UI tree. Icon-only buttons without labels or custom-drawn keypads absent from the UI tree may not be detected, and harmless labels containing risky words may occasionally be refused.
- **Verified device matrix:** Verified on macOS with Node 24, Huawei HarmonyOS API 26, and `hdc` 3.2.0c. On other HarmonyOS releases or host OSes, `hidumper` lock/power output formats and protected Settings node IDs may vary — run `node src/cli.ts status` after connecting to check compatibility on your phone.
