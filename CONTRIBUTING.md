# 参与贡献

感谢关注 ModelDeck。这是一个 Windows 优先的本地 Ollama 桌面监控与管理面板，欢迎提交问题反馈、改进建议与代码补丁。

## 开发环境

- Node.js 20+，已安装并可运行 Ollama
- Windows 10 / 11 可体验完整功能；macOS / Linux 部分系统级采集会降级为 `—`

```bash
npm install
npm run build
npm start
```

在命令行直接启动 Electron 时，如环境变量中存在 `ELECTRON_RUN_AS_NODE`，需要先清除：

```bash
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .
```

## 提交 Issue 前请准备

1. 操作系统版本、Ollama 版本（`ollama --version`）与启动方式（托盘程序 / Windows 服务）
2. 可复现的操作步骤、期望行为与实际行为
3. 相关日志：应用内「服务日志」抽屉读取的是 `%USERPROFILE%\.modeldeck\logs` 下最新非空的 `server*.log`
4. **务必脱敏**：不要上传真实的 `config.json`、API Key、令牌、用量 SQLite 数据库、连接记录或私有模型名

## 代码边界

- 配置只由 Electron 主进程读取 `~/.modeldeck/config.json`；渲染层不直接读文件、不执行命令
- API Key 不明文进入渲染层、日志、URL 或轮询请求
- 采集失败或缺失的指标统一显示 `—`，不要构造伪造数值
- 子进程统一使用 `windowsHide: true` 与超时终止，避免命令行黑窗

## 提交 Pull Request

1. 从 `main` 建立新分支
2. 保证 `npm run build` 与 `node --check electron/main.cjs` 通过（CI 会自动执行）
3. PR 描述中写明改动目的、验证平台与 Ollama 版本
4. 避免提交运行时数据与本机私有路径
