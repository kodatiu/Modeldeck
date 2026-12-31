# ModelDeck
 ![Build](https://github.com/kodatiu/Modeldeck/actions/workflows/build.yml/badge.svg)
> 本地 Ollama 服务的桌面监控与模型管理面板（Electron + React + TypeScript）

ModelDeck 面向本地运行 Ollama 的用户，把「服务状态、模型常驻、对接信息、用量统计、GPU/资源、外部连接」集中到一个桌面窗口里。所有真实数据由 Electron 主进程采集并通过受控 IPC 提供给渲染层，缺失或采集失败的指标统一显示 `—`，不生成伪造数值。

<img width="100%" alt="image" src="https://github.com/user-attachments/assets/7ff26847-dd5a-4ef3-b9a9-08c3da638da2" />

## 更新日志

### 2026-12-27

| 阶段 | 更新内容 |
| --- | --- |
| 入口与连接修复 | 桌面唯一入口收敛为 `ModelDeck.lnk`（弃用 `.vbs` 与虚拟桌面）；配置隔离由主进程读取 `~/.modeldeck/config.json`；消除命令行黑窗；修复连接记录误采应用自身进程 |
| 服务守护与去脚本化 | 新增 Ollama 服务守护、开机自启、五态胶囊与弹层；`deck:control` 移除脚本调用，改由主进程直接拉起与预热；定位 Ollama 自身 `llama-server.exe` 黑窗来源 |
| 模型模块化与双工作区 | 抽离 `useOllamaModels`、通用组件与模型卡片模块；改为「双工作区 + 全宽连接记录 + 固定 64px 资源条」布局与响应式降级 |
| 用量与硬件监控 | 新增启动方式判定、模型目录体积统计、模型实测探针；用量存储由 JSON 迁移至 SQLite；新增 `gpuService`、`runningModels` 与四栏并列布局；修复 IO 队列嵌套死锁 |
| SQLite 迁移与十项修正 | SQLite 迁移与真实桌面验收；四栏 1.2fr 比例锁定、GPU 纵向铺满、核显共享内存中性灰识别、加载耗时/上下文使用率/长连接告警等 10 项修正 |
| 响应式与连接记录最终版 | 1600/1080px 断点与容器查询重构；GPU 严格匹配 `_engtype_3D` / `_engtype_Compute`；连接历史 7 天 / 500 条双上限、原子替换、损坏 `.bak` 重建、僵尸 PID 检测（11 条验收通过） |
| v3 界面与细节优化 | v3 规格 48 条验收；恢复模型对接信息与可复制 `curl` 示例；新增应用内 `server*.log` 日志抽屉、托盘模式隐藏服务管理器、卡片调用次数；细节优化 23 条（指标列宽、空白天占位点、网络吞吐真实采集、数据源一致性） |
| 模型开关与开源上线 | 恢复右上角常驻开关（`keep_alive: -1` + SQLite 持久化）、删除图标 tooltip 与强确认弹窗（45 条验收）；修复重启空白 Ollama 窗口；补齐 README / LICENSE / `.gitignore` / `config.example.json`，创建 `kodatiu/Modeldeck` 仓库 |

### 2026-12-28

| 阶段 | 更新内容 |
| --- | --- |
| 仓库完善与整理 | 补齐 `.gitignore`、GitHub Actions 构建检查、Issue 模板与 `CONTRIBUTING.md`；README 增加 CI 徽章与运行截图；74 个基线文件逐字节校验、关闭 Wiki、清理 60 个过程文件 |
| 用量统计卡片重构（69 条） | 聚合层补齐请求次数、总 Token、速度、首字延迟、最长耗时、缓存命中/未命中 Token 与结果分布，并实现上一周期环比（5 分钟缓存）；新增用量 / 性能 / 缓存三视角切换、4 列核心指标与语义着色；柱状图改等间隔三档刻度、图例显隐重算、空白天占位与防溢出 tooltip；新增「按模型用量」分布条并联动模型卡片滚动高亮 1.5s；Token 统一千分位 |
| 用量统计修复与优化（36 条） | 请求进入即写入模型名与 0 Token，解析失败记 `__parse_error__` 并保留原始请求体前 200 字符，历史空模型从日志回填或标「未知（历史）」；图表区分「无数据占位点 / 0 值系列色细线 / 正常柱体」三态；刻度小数自适应且三档互异；缓存视角改单轴堆叠柱并标注命中率；环比全空统一提示；按模型用量新色阶 |
| 同步与 CI 复验 | 重建 3 份交付包；两轮共 14 个变更文件同步至线上，74/75 基线文件逐字节一致（README 差异为 CI 徽章与截图）；GitHub Actions 构建 success，Build 徽章转绿 |

### 2026-12-31

| 阶段 | 更新内容 |
| --- | --- |
| 系统托盘与单实例 | 点击窗口关闭按钮最小化到系统托盘；托盘左键恢复窗口、右击菜单提供「显示 ModelDeck」与「退出 ModelDeck」；新增单实例锁避免重复托盘图标与重复采集 |
| 托盘与窗口图标统一 | 托盘图标与窗口图标统一从应用可执行文件读取（`app.getFileIcon`），与桌面快捷方式图标保持一致；读取失败时回退内嵌 PNG |

## 核心功能

- **窗口与系统托盘**：点击窗口右上角关闭按钮最小化到系统托盘（程序继续驻留，窗口不可见时暂停轮询）；左键单击托盘图标恢复并聚焦窗口，右击菜单可选择「显示 ModelDeck」或「退出 ModelDeck」真正退出；单实例锁避免重复托盘图标与重复采集。
- **服务守护与自启**：一键启动 / 停止 / 重启 Ollama，读取真实运行状态、PID、版本、监听地址与环境变量；检测并切换开机自启；应用内日志抽屉（读取最新非空 `server*.log`，支持刷新、复制、系统打开）；托盘模式自动隐藏无意义的「服务管理器」。
- **模型自动识别与常驻开关**：自动拉取 `/api/tags` 识别新增模型；卡片右上角常驻开关开启时以 `keep_alive: -1` 加载并持久化到 SQLite，应用重启后自动恢复；关闭时弹确认并立即以 `keep_alive: 0` 卸载释放显存，状态转为「未加载」、显存显示 `—`。
- **模型操作与对接信息**：点击模型查看接口地址、API 类型、请求路径、模型标识、超时、健康检查、运行参数与可复制的 `curl` 示例（URL 中的凭据会被剥离）；支持编辑 Modelfile；删除图标提供悬停提示（含实际磁盘占用）与强确认弹窗（输入模型名校验、进度反馈、常驻模型先卸载、成功/失败提示），删除后仅清理 `model_config`，用量/GPU/连接历史保留。
- **用量统计**：基于 `sql.js`（WASM SQLite）实时记录请求、Token、生成速度、首字延迟与缓存命中；请求进入即写入模型名，解析失败标记「解析失败」并保留原始请求体前 200 字符，历史空模型自动从日志回填或标记「未知（历史）」，Token 无数据记 0。顶部 4 列核心指标 + 上一周期环比（天/时/近 30 天均值，5 分钟缓存）；卡片右上角可切换 **用量 / 性能 / 缓存** 三种视角，柱状图采用等间隔三档刻度、图例点击显隐并重算 Y 轴，区分「无数据占位点 / 0 值系列色细线 / 正常柱体」三态，缓存视角为单轴堆叠柱（命中绿 + 未命中灰）并标注柱顶命中率。下方「按模型用量」横向分布条支持悬停查看明细、点击滚动定位到对应模型卡片并高亮 1.5s；支持明细抽屉与 CSV 导出。
- **硬件与资源监控**：GPU 采集链 `nvidia-smi` → Windows `Get-Counter '\GPU Engine(*)\Utilization Percentage'`（严格匹配 `_engtype_3D` / `_engtype_Compute`，排除 Copy/Video）→ WMI；核显共享系统内存以中性灰展示，不误报 `AdapterRAM`；统一内存数据源在 GPU 栏与底部资源条保持一致；网络吞吐取物理网卡（过滤 isatap / Loopback / Teredo / vEthernet 等虚拟适配器），自动换算 KB/s 与 MB/s，连续 3 次失败显示过期警告。
- **连接记录**：`netstat -ano -p TCP` + `tasklist /FO CSV /NH` 快照并辅以短连接补采；过滤自身进程、Ollama 服务 PID 与监听端口，标识远端 `remote:IP`；僵尸 PID 检测与 30 分钟归档；7 天 / 500 条双上限、1s 防抖、`.tmp` 原子替换与损坏 `.bak` 重建；抽屉支持筛选分页，页面不可见时暂停轮询。

## 架构与安全边界

```
src/ (React 渲染层)  --contextBridge-->  electron/preload.cjs  --ipcMain-->  electron/main.cjs
                                                                               ├── ollamaService  服务与日志
                                                                               ├── usageService   用量与 SQLite
                                                                               ├── connectionStore 连接历史
                                                                               ├── gpuService      GPU 采集
                                                                               └── modelProbe / runningModels
```

- 配置只由主进程读取 `~/.modeldeck/config.json`，渲染层不直接读文件、不执行命令。
- API Key 不明文进入渲染层、日志、URL 或轮询请求；缺失真实指标显示 `—`。
- 统一互斥 IO 队列，子进程 `windowsHide: true`，超时 `SIGKILL`（性能计数器 3s），避免命令行黑窗。
- 服务启动后会自动隐藏外部 Ollama 托盘程序在服务重启期间弹出的空白 WebView 窗口（仅隐藏窗口，不终止托盘或服务）。

## 平台支持

| 平台 | 支持情况 |
| --- | --- |
| Windows 10 / 11 | 完整支持（服务守护、性能计数器、TCP 连接快照、常驻模型、网络吞吐） |
| macOS | 基础监控与 `netstat -ib` 网络采样；性能计数器与 TCP 快照相关能力降级 |
| Linux | 基础监控与 `/proc/net/dev` 网络采样；性能计数器与 TCP 快照相关能力降级 |

已在 Windows + Ollama 0.40.26 环境完成真实桌面验收。

## 安装与运行

需要 Node.js 20+ 与已安装的 Ollama。

```bash
npm install
npm run build
npm start
```

`npm run build` 会依次执行渲染层 TypeScript/Vite 构建与 `electron/service` 下两个 TS 服务的编译。

在命令行直接运行 Electron 时，如环境变量中存在 `ELECTRON_RUN_AS_NODE`，需先清除：

```bash
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .
```

## 配置

主进程读取 `~/.modeldeck/config.json`（Windows 为 `%USERPROFILE%\.modeldeck\config.json`）。仓库内提供不含真实凭据的 [`config.example.json`](./config.example.json)。运行时数据同样位于 `~/.modeldeck/`（用量 SQLite、连接记录及其备份）。

> 请勿把真实的 `config.json`、SQLite 数据库、日志或连接记录提交到仓库；`.gitignore` 已默认排除这些文件。

## 目录结构

```
electron/
  main.cjs                 主进程入口、IPC 与采集调度
  preload.cjs              contextBridge 安全接口
  service/                 服务守护、用量、连接、GPU 等采集模块
src/
  api/                     渲染层 IPC 封装与格式化
  components/              仪表盘、工作区、模型卡片、统计与连接抽屉
  hooks/                   轮询调度与业务 hooks
  store/                   Zustand 全局状态
  types.ts                 共享类型
```

## 开发

```bash
npm run dev       # Vite 开发服务器
npm run build     # 完整构建
npm run preview   # 预览构建产物
```

## 已知限制

- Windows 为主要目标平台；macOS / Linux 的部分系统级采集能力会降级为 `—`。
- `electron/service/ollamaService.ts` 中保留了本机既有部署目录 `D:\Ollama\app\ollama.exe` 与 `D:\Ollama\logs` 作为候选回退路径，其他机器会自动优先使用注册表、标准安装目录或 `App Paths`；可按自己的安装位置调整候选列表。
- 项目不包含 Ollama 启动/停止脚本、模型文件或运行时配置；`launch.vbs` 为已弃用的历史遗留文件，不纳入仓库。
- 系统级性能计数器采集在受限权限环境下可能失败，应用会展示明确提示与过期值警告。

## 许可

[MIT](./LICENSE)
