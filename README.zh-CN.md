<div align="center">

<img src="./assets/logo.svg" width="84" height="84" alt="AGY Tidy Logo" />

# AGY Tidy

**零依赖、零额度消耗的 Google Antigravity 对话状态胶囊、批量整理面板、原生置顶自动重排与 20 步可撤销工具。**

[English](./README.md) | **简体中文**

<p>
  <a href="https://github.com/tami302/agy-tidy/releases"><img src="https://img.shields.io/github/v/release/tami302/agy-tidy?style=flat-square&color=c65d3b&label=Release" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-15803d?style=flat-square" alt="Node.js >= 22" />
  <img src="https://img.shields.io/badge/Dependencies-0-1e293b?style=flat-square" alt="零依赖" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-334155?style=flat-square" alt="支持平台" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-0f766e?style=flat-square" alt="MIT 协议" /></a>
</p>

[为什么做它](#为什么做它) · [快速安装](#快速安装) · [四态管理](#四态管理) · [侧栏核心能力](#侧栏核心能力) · [顶栏胶囊与自动重排](#可选开启顶栏胶囊与原生自动重排) · [安全边界](#安全与红线) · [常见问题](#常见问题)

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
- **绝不删除，100% 可逆**：无论是单条打标、内联改名还是批量清理，都只修改 `title`、`pinned`、`archived` 三个字段，并自带持久化 20 步撤销历史。
- **开箱即用，按需增强**：装完即可在官方侧栏面板（`has_web_ui: true`）完成全部整理、批量清理、改名和归档检索；若客户端开启了 `--remote-debugging-port=0`，还会自动在对话右上角挂载带悬停齿轮的快捷胶囊、支持侧栏点击直达对话，并可自动分组重排原生左侧置顶栏。

---

## 四态管理

| 状态 | 标题前缀 | 置顶 / 归档 | 保护锁与撤销 |
| :--- | :---: | :--- | :--- |
| **`★ 永久`** *（同步识别手写 `//`）* | `★ ` / `//` | 置顶、未归档 | **防误归档保护锁** — 取消永久前自动拦截归档；误点降级为 `▸ 进行中` 也可一键撤销 |
| **`▸ 进行中`** | `▸ ` | 置顶、未归档 | 标记正在推进的对话；再次点击可取消置顶 |
| **`收工` / `还原`** | *（清除前缀）* | 取消置顶、未归档 | 去掉状态前缀并撤顶（在归档抽屉中显示为「还原」）；自动记入 **20 步撤销历史** |
| **`归档`** | *（清除前缀）* | 取消置顶、已归档 | **2.6 秒二次确认（`确认?`）**，运行中的对话额外警告；永久对话自动拦截；记入 **20 步撤销历史** |

### 双层撤销保障
1. **4.8 秒即时撤销浮窗**：点完「收工」「还原」「归档」「改名」「批量整理」或取消永久置顶后立刻弹出，手滑一键还原。
2. **20 步持久历史记录**：原子写入 `~/.gemini/config/agy-tidy/history.json`，重启 Antigravity 也不丢失，自带并发锁、外部修改冲突检测与批量操作的整批原子回滚。

---

## 侧栏核心能力

- **点击标题一键直达对话**：在侧栏搜到任意对话后直接点标题即可切换过去（未开调试口时自动降级为复制标题）。
- **运行中状态指示与防误归档**：正在执行 AI 任务的对话会显示 `运行中` 呼吸徽标，对其点归档时主动弹出风险警告。
- **批量整理模式 + 整批原子撤销**：点工具栏「批量」勾选多条（或一键「全选可见」），执行「批量收工 / 批量还原 / 批量归档」，自动跳过 `★` 与 `//` 永久保护对话，整批变更合并为 1 条撤销记录，一键整批还原。
- **计数角标、排序切换与归档搜索透传**：筛选按钮实时显示各类条数；支持「最近 / 标题」排序切换；在「全部」下搜索时若归档抽屉有匹配项，底部会自动给出可展开的命中提示。
- **内联快速重命名**：卡片内一键改名，自动保留当前的 `★` / `//` / `▸` 状态前缀，且同样记入撤销历史。

---

## 快速安装

### 环境要求
- **Google Antigravity** 桌面端
- 系统 `PATH` 中已安装 **Node.js `>= 22.0.0`**（用于原生 `fetch` 与 `WebSocket`）

### 方式一：一行命令安装（无需 Git，推荐）

直接从 [GitHub Releases](https://github.com/tami302/agy-tidy/releases) 下载干净的发布包并解压到插件目录；若下载失败会立刻中止，绝不误删已有插件。

**Windows (PowerShell)：**
```powershell
$ErrorActionPreference='Stop'; $p="$env:USERPROFILE\.gemini\config\plugins"; $z="$env:TEMP\agy-tidy.zip"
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

## 可选：开启顶栏胶囊与原生自动重排

Antigravity `2.33+` 默认关闭本地 DevTools 调试端口。**AGY Tidy 绝不会私自修改你的系统快捷方式，也不会强杀重启客户端。**

不开调试口时，官方侧栏面板已经具备全部打标、批量整理、改名、筛选、归档与撤销能力；若希望同时启用：
- 对话右上角的**快捷状态胶囊**（`★ 永久`、`▸ 进行中`、`收工`、`归档`、`历史`，外加最左侧悬停展开的**设置齿轮按钮**，可一键开关右侧面板），
- 侧栏面板**点击标题一键跳转对话**，以及
- **原生左栏置顶自动重排**（支持「★ 永久在前 / ▸ 进行中在前」，即便隐藏顶栏胶囊也可后台独立生效），

请在启动 Antigravity 时加上以下参数：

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
  └── 可选顶栏胶囊与原生自动重排 ◀────────────────────┘ (仅在开启 --remote-debugging-port=0 时挂载)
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
  不是。侧栏面板的打标、批量整理、改名、搜索和 20 步撤销都不需要调试端口就能正常使用。该提示仅表示当前未开启可选的顶栏胶囊与原生左栏自动重排。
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
