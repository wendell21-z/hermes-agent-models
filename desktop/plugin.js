const levels = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
];
const same = (a, b) =>
  a &&
  b &&
  a.model === b.model &&
  a.provider === b.provider &&
  a.effort === b.effort;
async function load(rpc) {
  const { profiles, install_id: id } = await rpc("profiles.list", {
    include_sessions: false,
  });
  const rows = [];
  for (const { name, provider, model } of profiles) {
    const { value: effort } = await rpc("config.get", {
      profile: name,
      key: "reasoning",
    });
    rows.push({ name, provider, model, effort });
  }
  return { rows, id };
}
async function apply(rpc, snapshot, names, patch, t = (en) => en) {
  const fresh = await load(rpc),
    find = (s, n) => s.rows.find((r) => r.name === n);
  if (
    !snapshot.id ||
    fresh.id !== snapshot.id ||
    [...names, ...(patch.name ? [patch.name] : [])].some(
      (n) => !same(find(snapshot, n), find(fresh, n)),
    )
  )
    throw Error(
      t(
        "Machine or settings changed. Refresh and try again.",
        "设备或配置已变化，请刷新后重试",
      ),
    );
  const errors = [];
  let changed = 0,
    skipped = 0;
  for (const name of names) {
    const old = find(fresh, name),
      next = { ...old, ...patch, name };
    if (same(old, next)) {
      skipped++;
      continue;
    }
    try {
      if (next.model !== old.model || next.provider !== old.provider) {
        if (!next.provider || !next.model)
          throw Error(
            t(
              "Specify both provider and model.",
              "需要同时填写 Provider 和模型",
            ),
          );
        const res = await rpc("profiles.configure", {
          name,
          provider: next.provider,
          model: next.model,
        });
        if (res.confirm_required)
          throw Error(
            res.confirm_message +
              t(
                " Confirm this choice in Hermes model settings first.",
                " 请先在原生模型设置中确认。",
              ),
          );
        if (!res.applied?.model)
          throw Error(
            t(
              "Model not saved. Check provider access and availability.",
              "模型未保存，请检查该 Agent 的服务商和模型是否可用",
            ),
          );
      }
      if (next.effort !== old.effort) {
        if (!levels.includes(next.effort))
          throw Error(t("Unsupported reasoning level", "不支持的推理等级"));
        await rpc("config.set", {
          profile: name,
          key: "reasoning",
          value: next.effort,
          scope: "global",
        });
      }
      changed++;
    } catch (e) {
      errors.push(name + " · " + e.message);
    }
  }
  const after = await load(rpc);
  for (const name of names)
    if (
      !same(find(after, name), { ...find(fresh, name), ...patch }) &&
      !errors.some((e) => e.startsWith(name + " · "))
    ) {
      changed--;
      errors.push(name + t(" · Verification failed", " · 回读不一致"));
    }
  return { after, changed, skipped, errors };
}
// UI
import * as React from "react";
import {
  host,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  PALETTE_AREA,
} from "@hermes/plugin-sdk";
const h = React.createElement,
  rpc = (method, params) => host.request(method, params);
const border = "1px solid var(--ui-stroke-secondary)",
  accent = "var(--ui-accent)",
  muted = { color: "var(--ui-text-secondary)", fontSize: 13 },
  flex = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 },
  box = { border, borderRadius: 14, padding: 18, marginTop: 18 },
  control = {
    border,
    borderRadius: 8,
    padding: "9px 12px",
    color: "inherit",
    background: "transparent",
    font: "inherit",
    minWidth: 0,
  };
function Panel() {
  const [zh, setZh] = React.useState(() => /^zh/i.test(navigator.language));
  const t = (en, cn) => (zh ? cn : en);
  const [snap, setSnap] = React.useState(null),
    [picked, setPicked] = React.useState([]),
    [busy, setBusy] = React.useState(false),
    [msg, setMsg] = React.useState(""),
    [catalog, setCatalog] = React.useState([]),
    [provider, P] = React.useState(""),
    [model, M] = React.useState(""),
    [effort, E] = React.useState("");
  const lock = React.useRef(false),
    rows = snap?.rows || [],
    main = rows.find((r) => r.name === "default"),
    team = rows.filter((r) => r !== main),
    diff = team.filter((r) => !same(r, main)).length;
  async function run(fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg(
        e.message +
          t(
            " · Refresh to check for partial changes.",
            " · 请刷新核对，部分更改可能已保存。",
          ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function refresh() {
    return run(async () => {
      const s = await load(rpc);
      setSnap(s);
      setPicked(s.rows.map((r) => r.name));
      setCatalog([]);
      P("");
      M("");
      E("");
    });
  }
  React.useEffect(() => {
    refresh();
  }, []);
  function save(names, values) {
    return run(async () => {
      const r = await apply(rpc, snap, names, values, t);
      setSnap(r.after);
      setMsg(
        [
          t(
            `Updated ${r.changed} · Unchanged ${r.skipped} · Errors ${r.errors.length}`,
            `已更新 ${r.changed} · 无需更改 ${r.skipped} · 异常 ${r.errors.length}`,
          ),
          ...r.errors,
        ].join("\n"),
      );
    });
  }
  const btn = (title, fn, disabled = false, primary = false) =>
    h(
      "button",
      {
        onClick: fn,
        disabled: busy || disabled,
        style: {
          ...control,
          cursor: "pointer",
          opacity: busy || disabled ? 0.48 : 1,
          ...(primary
            ? { borderColor: accent, color: accent, fontWeight: 650 }
            : {}),
        },
      },
      title,
    );
  const list = (id, label, value, change, options) =>
    h(
      "label",
      { style: { display: "grid", gap: 6, flex: "1 1 160px" } },
      h("span", { style: muted }, label),
      h("input", {
        list: id,
        placeholder: t("Keep current", "保持不变"),
        style: control,
        value,
        disabled: busy,
        onChange: (e) => change(e.target.value),
      }),
      h(
        "datalist",
        { id },
        ...[...new Set(options.filter(Boolean))].map((v) =>
          h("option", { key: v, value: v }),
        ),
      ),
    );
  const names = rows.map((r) => r.name),
    all = picked.length === names.length;
  const patch = Object.fromEntries(
    Object.entries({
      provider: provider.trim(),
      model: model.trim(),
      effort,
    }).filter(([, v]) => v),
  );
  return h(
    "div",
    {
      style: {
        height: "100%",
        overflow: "auto",
        fontSize: 14,
        lineHeight: 1.5,
      },
    },
    h(
      "div",
      { style: { maxWidth: 960, margin: "auto", padding: "28px 5% 80px" } },
      h(
        "div",
        { style: { ...flex, justifyContent: "space-between" } },
        h(
          "strong",
          { style: { fontSize: 23 } },
          t("Agent Models", "Agent 模型管理"),
        ),
        h(
          "div",
          { style: flex },
          btn(zh ? "English" : "中文", () => setZh(!zh)),
          btn(t("Refresh", "刷新"), refresh),
        ),
      ),
      h(
        "p",
        { style: muted },
        t(
          "Saved defaults for new chats only. Session overrides, keys and custom URLs are not copied.",
          "管理已保存的默认值，不读取当前聊天的临时选择。新会话生效；不复制密钥或自定义地址。",
        ),
      ),
      main &&
        h(
          "section",
          {
            style: {
              ...box,
              background:
                "color-mix(in srgb, var(--ui-accent) 5%, transparent)",
            },
          },
          h(
            "div",
            { style: muted },
            t(
              `Default agent · ${diff} members differ`,
              `主 Agent · default　/　${diff} 个成员与主配置不同`,
            ),
          ),
          h(
            "div",
            {
              style: {
                fontSize: 18,
                fontWeight: 600,
                margin: "8px 0 14px",
                overflowWrap: "anywhere",
              },
            },
            [main.provider, main.model, main.effort].join("   /   "),
          ),
          btn(
            t(
              `Sync all ${team.length} members`,
              `一键同步到全部 ${team.length} 个成员`,
            ),
            () =>
              save(
                team.map((r) => r.name),
                main,
              ),
            !diff,
            true,
          ),
          h(
            "div",
            { style: { ...muted, marginTop: 8 } },
            t(
              "This updates every member, regardless of the selection below.",
              "同步全部成员，不受下方勾选影响。",
            ),
          ),
        ),
      h(
        "div",
        {
          role: "status",
          style: {
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            color: accent,
            marginTop: 12,
          },
        },
        busy ? t("Working…", "正在处理，请稍候…") : msg,
      ),
      snap &&
        h(
          "section",
          { style: box },
          h(
            "div",
            { style: flex },
            h(
              "strong",
              { style: { flex: 1 } },
              t(
                `Batch edit · ${picked.length}/${rows.length} selected`,
                `批量设置 · 已选 ${picked.length}/${rows.length}`,
              ),
            ),
            btn(
              all ? t("Clear selection", "清空选择") : t("Select all", "全选"),
              () => setPicked(all ? [] : names),
            ),
            btn(t("Members only", "仅成员"), () =>
              setPicked(team.map((r) => r.name)),
            ),
          ),
          h(
            "div",
            { style: { overflowX: "auto", margin: "12px 0 18px" } },
            h(
              "div",
              { style: { minWidth: 480 } },
              ...[
                {
                  name: "Agent",
                  provider: "Provider",
                  model: "Model",
                  effort: t("Reasoning", "推理等级"),
                },
                ...rows,
              ].map((r, i) =>
                h(
                  "label",
                  {
                    key: i,
                    style: {
                      display: "grid",
                      gridTemplateColumns: "1.2fr 1.2fr 1.8fr .8fr",
                      gap: 10,
                      padding: "10px 0",
                      borderBottom: border,
                      overflowWrap: "anywhere",
                      ...(i ? { cursor: "pointer" } : muted),
                    },
                  },
                  h(
                    "span",
                    null,
                    i
                      ? h("input", {
                          type: "checkbox",
                          checked: picked.includes(r.name),
                          disabled: busy,
                          style: { accentColor: accent, marginRight: 8 },
                          onChange: (e) =>
                            setPicked(
                              e.target.checked
                                ? [...picked, r.name]
                                : picked.filter((n) => n !== r.name),
                            ),
                        })
                      : null,
                    r.name,
                  ),
                  h("span", null, r.provider),
                  h("span", null, r.model),
                  h("span", null, r.effort),
                ),
              ),
            ),
          ),
          h(
            "div",
            { style: flex },
            list(
              "am-provider",
              "Provider",
              provider,
              (v) => {
                P(v);
                M("");
              },
              [...rows.map((r) => r.provider), ...catalog.map((r) => r.slug)],
            ),
            list("am-model", "Model", model, M, [
              ...rows
                .filter((r) => !provider || r.provider === provider)
                .map((r) => r.model),
              ...catalog
                .filter((r) => !provider || r.slug === provider)
                .flatMap((r) => r.models || [])
                .filter((x) => typeof x === "string"),
            ]),
            h(
              "label",
              { style: { display: "grid", gap: 6, flex: "1 1 120px" } },
              h("span", { style: muted }, t("Reasoning", "推理等级")),
              h(
                "select",
                {
                  value: effort,
                  style: control,
                  disabled: busy,
                  onChange: (e) => E(e.target.value),
                },
                h("option", { value: "" }, t("Keep current", "保持不变")),
                ...levels.map((v) => h("option", { key: v, value: v }, v)),
              ),
            ),
          ),
          h(
            "p",
            { style: { ...muted, margin: "12px 0" } },
            t(
              "Enter IDs or load options from the default agent. Changing provider requires a model. Access and reasoning support vary by agent and model.",
              "可直接输入，或加载主 Agent 的模型列表。切换服务商时请同时填写模型。可用性和推理等级取决于各自的授权与模型。",
            ),
          ),
          h(
            "div",
            { style: flex },
            btn(t("Load options", "加载可选模型"), () =>
              run(async () => {
                const c = await rpc("model.options", {
                  profile: main?.name || names[0],
                  explicit_only: true,
                });
                setCatalog(c.providers);
                setMsg(
                  t(
                    `Loaded ${c.providers.length} providers. Open an input for suggestions.`,
                    `已加载 ${c.providers.length} 个服务商，点击输入框查看候选。`,
                  ),
                );
              }),
            ),
            btn(
              t(
                `Apply to ${picked.length} agents`,
                `应用到所选 ${picked.length} 个 Agent`,
              ),
              () => save(picked, patch),
              !picked.length ||
                !Object.keys(patch).length ||
                (!!patch.provider && !patch.model),
              true,
            ),
          ),
        ),
    ),
  );
}
export default {
  id: "agent-models",
  name: "Agent Models",
  description: "Sync provider, model and reasoning across agents",
  register(ctx) {
    const path = "/agent-models",
      label = /^zh/i.test(navigator.language)
        ? "Agent 模型管理"
        : "Agent Models";
    ctx.registerMany([
      { id: "page", area: ROUTES_AREA, data: { path }, render: () => h(Panel) },
      {
        id: "nav",
        area: SIDEBAR_NAV_AREA,
        data: { path, label, codicon: "settings-gear" },
      },
      {
        id: "open",
        area: PALETTE_AREA,
        data: {
          id: "agent-models.open",
          label,
          keywords: [
            "Agent 模型管理",
            "Agent Models",
            "model",
            "provider",
            "同步",
            "推理",
          ],
          run: () => host.navigate(path),
        },
      },
    ]);
  },
};
