# Agent Models · Agent 模型管理

Copy the **default** agent’s saved provider, model and reasoning effort to every other profile on the connected Hermes machine. Or change only selected agents, leaving blank fields alone. No routing rules or background syncing.

![Agent Models panel with isolated test profiles](panel.png)

## Install · 安装

Hermes Desktop 1.1.1 or newer. Review the source before installing from GitHub.

```sh
hermes plugins install wendell21-z/hermes-agent-models --enable
```

Turn on **Agent Models** in Capabilities → Plugins if needed. Search for **Agent Models** or **Agent 模型管理** in the command palette (⌘K on macOS). If migrating from a standalone desktop copy, move it outside `desktop-plugins` first. Switch the panel between English and Chinese using its language button.

- **Sync all** ignores checkboxes and targets every member except `default`. It is a one-time write, not a link to future changes.
- **Batch edit** initially selects everyone, including `default`. Choose **Members only** to exclude it. Enter exact IDs or load suggestions. Changing provider requires entering a model as well.
- Defaults apply to new chats, not session overrides. Effective reasoning defaults may become explicit. Each agent needs its own provider access and compatible model. Custom endpoints, credentials, fallback chains and per-model overrides are not copied. Matching IDs need not point to identical endpoints.
- The panel rechecks settings before writing, skips matches and reads back the results. Changes are **not transactional**: if an operation fails, refresh and check partial updates. There is no automatic undo. Record your prior settings before large changes.

## Disclosure

Desktop-only SDK plugin. On open and refresh it reads the connected machine’s profile roster, install ID and reasoning settings (`profiles.list`, `config.get`). Load options requests the default profile’s model inventory (`model.options`); Hermes may query providers. User-initiated writes use `profiles.configure` and `config.set` on the connected gateway. Hermes may validate provider access. No direct third-party requests, credential file access, shell commands, telemetry, background jobs, local snapshots, Python dependencies or registered agent tools. The screenshot shows the React panel in a browser test harness using isolated Hermes gateway profiles, not a user's machine.

## 中文说明

安装后在「功能 → 插件」中启用 Agent Models，按 ⌘K 搜索「Agent 模型管理」。点击 **中文** 可切换语言。上方按钮一次性同步主 Agent 的默认设置给全部成员，不受勾选影响；下方批量编辑默认全选，空白项保留原值。仅影响新会话，不复制密钥或自定义服务地址。写入不是原子操作，失败后请刷新核对；修改前请自行记录旧值。

MIT · See LICENSE.
