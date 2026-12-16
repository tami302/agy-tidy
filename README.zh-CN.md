# AGY Tidy

**零依赖、零额度消耗的 Google Antigravity 对话状态胶囊与 20 步可撤销整理面板。**

[English](./README.md) | 简体中文

<p align="center">
  <img src="./assets/preview-zh.png" width="440" alt="AGY Tidy 侧栏面板预览" />
</p>
<p align="center"><sub>以上预览图中的对话均为虚构演示数据。</sub></p>

> **免责声明：** AGY Tidy 是独立开源插件，与 Google LLC 无隶属或背书关系。

---

## 核心特性

- **0 Token 消耗、0 外部依赖**：纯 Node.js（`>= 22.0.0`，无需 `npm install`），直连本地 `ConversationService`，点击 ~50ms 生效。
- **绝不删除，100% 可逆**：代码层硬拦截任何 `DeleteConversation` 调用，只修改 `title`、`pinned`、`archived` 三个可逆字段。
- **四态清晰门牌号**：
  - **`★ 永久`**（同时识别手打的 `//` 前缀）：永久置顶并开启防误归档保护锁。
  - **`▸ 进行中`**：正在推进的临时置顶。
  - **`收工`**：取消置顶并去掉状态前缀。
  - **`归档`**：2.6 秒二次确认（`确认?`），遇到 `★` / `//` 永久对话自动拦截。
- **双层 20 步持久撤销**：
  - 每次执行「收工 / 归档 / 取消置顶」都会原子持久化到 `~/.gemini/config/agy-tidy/history.json`（最多保留 20 条，重启不丢）。
  - 操作后立即弹出 **4.8 秒快捷「撤销」浮窗**，随时也可在历史列表里一键还原标题、置顶和归档状态。
- **官方侧栏开箱即用 + 顶栏胶囊自动探针**：
  - **官方侧栏面板（`has_web_ui: true`）**：装完即可直接打开使用，**无需开启调试端口、不改系统快捷方式、不重启杀进程**。
  - **顶栏快捷胶囊（自动探测）**：当检测到 `--remote-debugging-port=0` 调试端口时，自动在对话页右上角挂载 5 枚状态胶囊；未开启时在侧栏顶部温和提示，并提供按系统分列的文字指引与一键复制参数按钮。
- **中英双语切换（`中文 / EN`）& 自动跟随明暗主题**。

---

## 环境要求

- **Google Antigravity** 桌面端
- 系统 `PATH` 中已安装 **Node.js `>= 22.0.0`**（用于原生 `WebSocket` 与 `fetch`）

---

## 安装方式

将本仓库克隆或复制到 Antigravity 插件目录即可：

**Windows (PowerShell)：**
```powershell
git clone https://github.com/tami302/agy-tidy.git "$env:USERPROFILE\.gemini\config\plugins\agy-tidy"
```

**macOS / Linux：**
```bash
git clone https://github.com/tami302/agy-tidy.git ~/.gemini/config/plugins/agy-tidy
```

随后重启 Antigravity（或刷新 **Customizations → Plugins**），启用 **AGY Tidy**，即可打开侧栏面板。

---

## 可选：开启对话页顶栏快捷胶囊

Antigravity `2.33+` 默认关闭本地 DevTools 调试端口。**AGY Tidy 绝不会私自修改你的快捷方式或强杀重启客户端。**

不开调试口时，官方侧栏面板已可完整完成全部打标、归档与撤销操作；若希望在对话右上角同时显示快捷胶囊，请在启动 Antigravity 时加上以下参数：

```text
--remote-debugging-port=0 --remote-debugging-address=127.0.0.1
```

- **Windows**：右键 Antigravity 快捷方式 → **属性** → 在「目标(T)」末尾空一格粘贴上述参数 → 完全退出并重新打开。
- **macOS**：
  ```bash
  open -a "Antigravity" --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1
  ```
- **Linux**：在 `.desktop` 启动项的 `Exec=` 末尾或终端启动命令后附加上述参数并重启。

> **提示：** 如果你已经安装了 Obsidian Prism 等自带调试端口启动参数的插件，AGY Tidy 会自动识别并直接点亮绿灯。

---

## 开发与测试

```bash
# 运行零依赖离线单测
npm test

# 本地浏览器独立预览面板（http://127.0.0.1:17896）
npm start
```

## 开源协议

[MIT](./LICENSE)
