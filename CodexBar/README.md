# CodexBar

CodexBar 是连接 Codex 与飞书的轻量 macOS 状态栏客户端。它不提供聊天输入框，只负责配置、运行状态和会话控制。

## 能力

- 多飞书机器人、别名、启停和连接状态
- 按机器人与飞书 `chat_id` 隔离消息上下文，每条指令直接启动独立 worker，不依赖 Codex 默认会话或 `thread/fork`
- 按项目绝对路径自行维护专属 Codex 会话，支持会话复用、忙时排队和项目绑定
- Codex 订阅状态、默认目录、沙箱和审批策略
- 锁屏期间保持飞书接入和 Codex 任务执行，RPC 断线或超时后自动重建 app-server 并安全重试
- 状态栏快捷查看执行中/排队会话
- 后台日志和 Codex/飞书连接重启

飞书 App Secret 存入 macOS Keychain。其他配置保存在：

```text
~/Library/Application Support/CodexBar/store.json
```

第一次启动会自动迁移本机已有的兼容机器人、会话与监控配置。

## 开发

```bash
cd CodexBar
swift run
```

CodexBar 使用本机 Node.js 启动独立后台宿主。

## 构建应用

```bash
bash CodexBar/scripts/build-app.sh
open CodexBar/dist/CodexBar.app
```

产物会内置 CodexBar 运行模块和飞书 Node 依赖，但仍使用本机 Node.js 与 Codex CLI，因此不引入 Electron、Chromium 或 ffmpeg。
