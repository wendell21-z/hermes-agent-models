# Agent Models · Agent 模型管理

Open **Agent Models** from the sidebar or command palette while any agent is focused. Keep Agent Models enabled on the default agent. Enable the unified plugin in Capabilities → Plugins. Version 1.3.0 needs both the Desktop and dashboard files and a compatible Hermes backend.

- Check only the agents you intend to edit. Provider and model choices come from the main agent. Leave the model blank to change reasoning alone.
- Applying a provider and model also repairs missing API keys for matching routes, when changing a member’s model or provider. Different existing credentials or conflicting endpoints are not overwritten. Named providers should use a `key_env` reference. OAuth sessions are not copied.
- Reasoning shows the agent default. New chats use the saved default. The execution log below Apply is local to the panel.
- Changes are not transactional. A failed model change can leave a provider definition or key in place. Refresh and check partial results before retrying.

## Data flow

The UI uses host.requestProfile to route roster and model operations through default on the active connection. The authenticated Hermes Desktop bridge posts only to /api/plugins/agent-models/settings on default because ctx.rest follows the focused agent. The backend checks authorization for writes and validates the target profile path. When applying a model it can copy that provider’s missing API key from the main `.env` into each selected agent’s `.env`. Only status and reasoning data return to the panel. Hermes may contact providers when discovering or validating models. No telemetry. The local backend depends on version-specific Hermes APIs.

## 中文说明

在主 Agent 启用插件后，可从同一连接的任意 Agent 打开。勾选目标，选择服务商和模型后点击 Apply。切换成员模型时可补齐缺失的 API Key，不覆盖已有的不同密钥。只调整推理等级时不用选模型。保存的是新对话默认值。底部日志框显示逐项结果。操作失败时可能已写入部分配置，请刷新核对。

MIT · See LICENSE.
