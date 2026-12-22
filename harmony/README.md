# Thumbs Harmony

Control a **Huawei HarmonyOS 5+ (HarmonyOS NEXT)** phone from your computer over `hdc` (USB or Wi-Fi) so AI agents like Claude Code, Codex, or Hermes can help you read and navigate Chinese apps (WeChat, Meituan, Dianping, Taobao, Xiaohongshu, Ctrip, Baidu Maps, Xianyu).

> Using HarmonyOS 4 or earlier? Those phones may still run the Android APK in the [root README](../README.md).

**Before you start:**
- **Sign in first:** Banking apps, Alipay, WeChat, and Xiaohongshu may block new logins while Developer Mode is on. Log in before enabling it.
- **Screen privacy:** Your AI model sees screenshots taken by the agent. Tapping and typing are blocked on PIN, password, and payment-code screens, but screenshots still show what is visible — stop the server before viewing private info.
- **Using a VPN in China?** Full-tunnel VPNs usually block local Wi-Fi debugging. Use a **USB cable** instead.

## 1. Set up your Huawei phone (~5 min, once)

### Turn on Developer Mode (开发者模式)
1. Open **设置** (Settings) → **关于手机** (About phone).
2. Tap **软件版本** (Software version) quickly **7 times**.
3. Tap **确认重启并开启** (Confirm restart and enable), enter your PIN, and let the phone restart.

### Pick USB (recommended) or Wireless debugging

**Option A — USB cable (easiest, works on hotel Wi-Fi & VPNs):**
1. Open **设置 → 系统 → 开发者选项** (Settings → System → Developer options).
2. Turn on **USB调试** (USB debugging) and **仅充电模式下允许ADB调试** (Allow debugging in charging-only mode).
3. Plug in a **USB data cable** and unlock your phone.

**Option B — Wireless debugging (cable-free on home Wi-Fi):**
1. Put your phone and computer on the same home Wi-Fi.
2. Open **设置 → 系统 → 开发者选项** → turn on **无线调试** (Wireless debugging) → tap **允许** (Allow).
3. Note the **IP:port** shown on screen (example: `192.168.1.23:45678`).

*(Pause anytime: turn off **USB调试** or **无线调试**. Turn off completely: switch off **开发者选项** → **确认重启并关闭**. Official Huawei visual guides: [Developer options](https://consumer.huawei.com/cn/support/content/zh-cn02842747/) · [Wireless debugging](https://consumer.huawei.com/cn/support/content/zh-cn16077659/).)*

## 2. Start the server

Requires **Node.js 24+** (`node -v`, zero `npm install` needed) and Huawei **`hdc`** (included in [DevEco Studio](https://developer.huawei.com/consumer/cn/deveco-studio/) / HarmonyOS Command Line Tools; auto-detected on `PATH` and standard SDK folders, or set `HDC_PATH=/path/to/hdc`).

```sh
cd harmony
node src/cli.ts connect               # USB (or pass 192.168.1.23:45678 for Wi-Fi)
node src/cli.ts status                # health check (hdc, phone, screen, screenshot)
node src/cli.ts keys create --name claude --scope navigate --expires 1d
node src/cli.ts serve
```

When your phone asks **是否信任此设备？** (Trust this device?), tap **始终信任** / **始终允许** (Always trust / Always allow), then re-run `connect` if the first try timed out.

## 3. Connect your AI agent

Store the printed token in `THUMBS_TOKEN` (shown once, never commit it).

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

**Generic JSON (Hermes and others):**
```json
{ "mcpServers": { "thumbs": { "type": "http", "url": "http://127.0.0.1:8765/mcp", "headers": { "Authorization": "Bearer ${THUMBS_TOKEN}" } } } }
```

## 4. Allow Chinese apps

By default, `navigate` keys can only touch apps on your allow-list (starts with Settings). Copy [`config-examples/apps.example.json`](config-examples/apps.example.json) (WeChat, Meituan, Dianping, Xiaohongshu, Ctrip, Taobao, Baidu Maps, Xianyu) to your state folder as `apps.json`, or add apps one by one:

```sh
node src/cli.ts apps add --name Meituan --name 美团 --bundle com.sankuai.hmeituan
node src/cli.ts apps list
```
