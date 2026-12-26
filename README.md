# Agent Models · Agent 模型管理

Batch edit saved settings for selected profiles. The panel automatically discovers each profile’s provider and model inventory. Choose a provider first, then a model from its list. No separate loading step.

![Agent Models panel with isolated test profiles](panel.png)

## Install · 安装

Hermes Desktop 1.1.1 or newer. Review the source before installing from GitHub.

```sh
hermes plugins install wendell21-z/hermes-agent-models --enable
```

Turn on **Agent Models** in Capabilities → Plugins if needed. Search for **Agent Models** or **Agent 模型管理** in the command palette (⌘K on macOS). If migrating from a standalone desktop copy, move it outside `desktop-plugins` first. Switch the panel between English and Chinese using its language button.

- **Batch edit** initially selects everyone. Uncheck any agents you want to leave alone. The menus show the union of profile inventories, including providers with no models. Counts show availability among selected profiles. For partial coverage, review unavailable profiles and explicitly narrow the selection. Same-name custom providers with different IDs also get a grouped choice when unambiguous: check the displayed profile-to-ID mapping before applying. A shared label does not guarantee a shared endpoint. Changing the selection resets both menus; changing the provider clears the model.
- Choose a model before applying a provider change. Leave both menus unchanged to edit reasoning alone. Inventory discovery does not prove that credentials are valid or sufficient.
- Defaults apply to new chats, not session overrides. Effective reasoning defaults may become explicit. Each agent needs its own provider access and compatible model. Custom endpoints, credentials, fallback chains and per-model overrides are not copied. Matching IDs need not point to identical endpoints.
- The panel rechecks settings before writing, skips matches and reads back the results. Changes are **not transactional**: if an operation fails, refresh and check partial updates. There is no automatic undo. Record your prior settings before large changes.

## Disclosure

Desktop-only SDK plugin. On open and refresh it reads the connected machine’s profile roster, install ID and reasoning settings (`profiles.list`, `profiles.describe` for missing model fields, `config.get`). The panel automatically requests each profile’s model inventory (`model.options`); Hermes may query providers. User-initiated writes use `profiles.configure` and `config.set` on the connected gateway. Hermes may validate provider access. If Desktop refuses a sessionless reasoning write with `invalid_params`, the panel uses `cli.exec` with fixed Hermes argv (not a shell) to verify `-p PROFILE config path` against the roster, then `-p PROFILE config set agent.reasoning_effort LEVEL --force` for an allowlisted effort. The flag permits the unregistered key on Hermes 1.1.1. No fallback for persistent reasoning or permission refusals. No direct third-party requests, credential file access, shell commands, telemetry, background jobs, local snapshots, Python dependencies or registered agent tools. The screenshot shows the React panel in a browser test harness using isolated Hermes gateway profiles, not a user's machine.

## 中文说明

安装后在「功能 → 插件」中启用 Agent Models，按 ⌘K 搜索「Agent 模型管理」。点击 **中文** 可切换语言。打开面板自动识别每个 Agent 的服务商和模型。默认全选，可按需勾选。先选择 Provider，再选择该服务商下的 Model；显示各 Agent 的服务商及可用数量，部分可用时可点击「仅勾选可用项」。同名不同 ID 的自定义服务商可选择组合项，提交前请核对各自连接。若桌面端拒绝无会话的推理设置，插件会先核对配置路径，再调用 Hermes 内置配置命令写入该等级。更换服务商后需重选模型。前两项保持不变可单独调整推理等级。仅影响新会话，不复制密钥或自定义服务地址。写入不是原子操作，失败后请刷新核对；修改前请自行记录旧值。

MIT · See LICENSE.