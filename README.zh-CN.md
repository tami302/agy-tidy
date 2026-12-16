<div align="center">

<img src="./assets/logo.svg" width="84" height="84" alt="AGY Tidy Logo" />

# AGY Tidy

**零依赖、零额度消耗的 Google Antigravity 对话状态胶囊与 20 步可撤销整理面板。**

[English](./README.md) | **简体中文**

<p>
  <a href="https://github.com/tami302/agy-tidy/releases"><img src="https://img.shields.io/github/v/release/tami302/agy-tidy?style=flat-square&color=c65d3b&label=Release" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-15803d?style=flat-square" alt="Node.js >= 22" />
  <img src="https://img.shields.io/badge/Dependencies-0-1e293b?style=flat-square" alt="零依赖" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-334155?style=flat-square" alt="支持平台" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-0f766e?style=flat-square" alt="MIT 协议" /></a>
</p>

[为什么做它](#为什么做它) · [快速安装](#快速安装) · [四态管理](#四态管理) · [顶栏胶囊](#可选开启顶栏快捷胶囊) · [安全边界](#安全与红线) · [常见问题](#常见问题)

<br />

<img src="./assets/preview-zh.png" width="440" alt="AGY Tidy 侧栏面板预览" />

<sub>以上预览图中的对话均为虚构演示数据。</sub>

</div>

> **免责声明：** AGY Tidy 是独立开源插件，与 Google LLC 无隶属或背书关系。

---

## 为什么做它

Antigravity 用上两周，左侧对话列表很快就会堆满几十上百条记录：长期常驻的主线被冲走、做到一半的任务找不着、想手动一条条改名置顶又太繁琐，直接点删除又怕手滑误删。

**AGY Tidy 用零 AI 额度解决这个问题：**
- **纯本地直连（~50ms）**：纯 Node.js 直连本机 `ConversationService`，不走大模型、零外部依赖、不用 `npm install`。
- **绝不删除，100% 可逆**：任何操作都只修改 `title`、`pinned`、`archived` 三个字段，并自带持久化 20 步撤销历史。
- **开箱即用，按需增强**：装完即可在官方侧栏面板（`has_web_ui: true`）完成全部整理；若客户端开启了 `--remote-debugging-port=0`，还会自动在对话右上角挂载 5 枚快捷胶囊。

---

## 四态管理

| 状态 | 标题前缀 | 置顶 / 归档 | 保护锁与撤销 |
| :--- | :---: | :--- | :--- |
| **`★ 永久`** *（同步识别手写 `//`）* | `★ ` / `//` | 置顶、未归档 | **防误归档保护锁** — 取消永久前自动拦截归档操作 |
| **`▸ 进行中`** | `▸ ` | 置顶、未归档 | 标记正在推进的对话；再次点击可取消置顶 |
| **`收工`** | *（清除前缀）* | 取消置顶、未归档 | 去掉状态前缀并撤顶；自动记入 **20 步撤销历史** |
| **`归档`** | *（清除前缀）* | 取消置顶、已归档 | **2.6 秒二次确认（`确认?`）**；永久对话自动拦截；记入 **20 步撤销历史** |

### 双层撤销保障
1. **4.8 秒即时撤销浮窗**：点完「收工」「归档」或取消置顶后立刻弹出，手滑一键还原。
2. **20 步持久历史记录**：原子写入 `~/.gemini/config/agy-tidy/history.json`，重启 Antigravity 也不丢失。

---

## 快速安装

### 环境要求
- **Google Antigravity** 桌面端
- 系统 `PATH` 中已安装 **Node.js `>= 22.0.0`**（用于原生 `fetch` 与 `WebSocket`）

### 方式一：一行命令安装（无需 Git，推荐）

直接从 [GitHub Releases](https://github.com/tami302/agy-tidy/releases) 下载干净的发布包并解压到插件目录，全程透明明文、不触发杀毒报毒。

**Windows (PowerShell)：**
```powershell
$p="$env:USERPROFILE\.gemini\config\plugins"; $z="$env:TEMP\agy-tidy.zip"
New-Item -ItemType Directory -Force -Path $p | Out-Null
Invoke-WebRequest -Uri "https://github.com/tami302/agy-tidy/releases/latest/download/agy-tidy.zip" -OutFile $z
Remove-Item "$p\agy-tidy" -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive -Path $z -DestinationPath $p -Force; Remove-Item $z -Force
```

**macOS / Linux：**
```bash
mkdir -p ~/.gemini/config/plugins && \
curl -fsSL https://github.com/tami302/agy-tidy/releases/latest/download/agy-tidy.zip -o /tmp/agy-tidy.zip && \
rm -rf ~/.gemini/config/plugins/agy-tidy && \
unzip -qo /tmp/agy-tidy.zip -d ~/.gemini/config/plugins && \
rm -f /tmp/agy-tidy.zip
```

### 方式二：Git 克隆（方便后续 `git pull` 更新）

**Windows (PowerShell)：**
```powershell
git clone https://github.com/tami302/agy-tidy.git "$env:USERPROFILE\.gemini\config\plugins\agy-tidy"
```

**macOS / Linux：**
```bash
git clone https://github.com/tami302/agy-tidy.git ~/.gemini/config/plugins/agy-tidy
```

### 方式三：手动下载 ZIP
1. 前往 [最新 Release 页面](https://github.com/tami302/agy-tidy/releases/latest) 下载 **`agy-tidy.zip`**。
2. 将压缩包内的 `agy-tidy` 文件夹解压到 `~/.gemini/config/plugins/`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\`）。

### 启用插件
重启 Antigravity（或在 **Customizations → Plugins** 中刷新），启用 **AGY Tidy**，即可打开侧栏面板。

---

## 可选：开启顶栏快捷胶囊

Antigravity `2.33+` 默认关闭本地 DevTools 调试端口。**AGY Tidy 绝不会私自修改你的系统快捷方式，也不会强杀重启客户端。**

不开调试口时，官方侧栏面板已经具备全部打标、筛选、归档与撤销能力；若希望在对话右上角同时显示 5 枚快捷胶囊，请在启动 Antigravity 时加上以下参数：

```text
--remote-debugging-port=0 --remote-debugging-address=127.0.0.1
```

- **Windows**：右键 Antigravity 快捷方式 → **属性** → 在「目标(T)」末尾空一格粘贴上述参数 → 完全退出并重新打开。
- **macOS**：
  ```bash
  open -a "Antigravity" --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1
  ```
- **Linux**：在 `.desktop` 启动项的 `Exec=` 末尾或终端启动命令后附加上述参数并重启。

> **提示：** 如果你已在使用其他开启了 `--remote-debugging-port=0` 的插件，AGY Tidy 会自动被动探测并点亮绿灯，无需重复配置。

---

## 安全与红线

- **双层硬拦截删除**：`DeleteConversation` 从未对外暴露，且在 RPC 入口和传输层双重拦截，拒绝任何删除调用。
- **严格本机回环**：所有 HTTP、ConversationService RPC 与 CDP WebSocket 连接仅限 `127.0.0.1` / `localhost` / `[::1]`，并校验 `Host` 与 `Origin`。
- **不碰系统配置与凭据**：绝不改写桌面/开始菜单快捷方式，绝不重启宿主进程，绝不读取外部账号凭据。
- **零联网上报**：不发起任何外网请求，仅在本机 `~/.gemini/config/agy-tidy/` 下保存 `preferences.json`、`history.json` 和 `agy-tidy.log`。

<details>
<summary><strong>架构简图与目录结构</strong></summary>

```text
Antigravity 客户端
  ├── 官方侧栏面板 (has_web_ui: true) ──▶ sidecars/panel/main.mjs (SidecarApp)
  │                                            │
  │                                            ├─▶ src/core/conv-bridge.mjs ──▶ 本地 ConversationService
  │                                            ├─▶ src/core/storage.mjs     ──▶ ~/.gemini/config/agy-tidy/
  │                                            └─▶ src/cdp/topbar-injector.mjs (被动回环 CDP 探针)
  └── 可选顶栏快捷胶囊 ◀───────────────────────────┘ (仅在开启 --remote-debugging-port=0 时挂载)
```

```text
agy-tidy/
├── plugin.json                  # Antigravity 插件清单
├── sidecars/panel/
│   ├── sidecar.json             # 官方侧栏 Sidecar 配置 (AUX_PANE)
│   ├── main.mjs                 # Sidecar 运行时与本地独立预览服务
│   └── sdk.mjs                  # 零依赖 sidecar_sdk 加载器
├── src/
│   ├── core/                    # ConversationService 桥接、原子存储、中英双语字典
│   ├── cdp/                     # 本机回环 CDP 客户端与被动顶栏注入器
│   └── ui/                      # 侧栏面板 (HTML/CSS/JS) 与顶栏胶囊 (CSS/JS)
└── test/offline.test.mjs        # 零依赖离线单测套件
```

</details>

---

## 常见问题

- **会消耗我的 AI Token 或对话额度吗？**
  完全不会。插件直接调用本机 `ConversationService` 接口，0 Token 消耗，响应约 50ms。
- **侧栏提示「顶栏快捷胶囊：未连接（未开启调试端口）」，是报错了吗？**
  不是。侧栏面板本身不需要调试端口就能正常使用。该提示仅表示当前未开启可选的对话顶栏快捷胶囊，可随时点「隐藏顶栏胶囊」或按指引开启调试参数。
- **怎么更新或彻底卸载？**
  - **更新**：重新跑一遍“方式一”的一行命令（或在插件目录内执行 `git pull`）。你的撤销历史与偏好保存在 `~/.gemini/config/agy-tidy/`，更新不会丢失。
  - **卸载**：在插件管理页关闭后，删掉 `~/.gemini/config/plugins/agy-tidy` 目录即可（如需连历史记录一起清理，再删 `~/.gemini/config/agy-tidy/`）。

---

## 开发与测试

```bash
# 运行零依赖离线单测
npm test

# 启动本地独立预览面板（http://127.0.0.1:17896）
npm start
```

## 开源协议

[MIT](./LICENSE)
