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
    names.some((n) => !same(find(snapshot, n), find(fresh, n)))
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
    [picked, updatePicked] = React.useState([]),
    [busy, setBusy] = React.useState(false),
    [msg, setMsg] = React.useState(""),
    [catalog, setCatalog] = React.useState(new Map()),
    [provider, P] = React.useState(""),
    [model, M] = React.useState(""),
    [effort, E] = React.useState("");
  const lock = React.useRef(false),
    rows = snap?.rows || [],
    team = rows.filter((r) => r.name !== "default");
  function setPicked(names) {
    updatePicked(names);
    P("");
    M("");
    setMsg("");
  }
  const [revision, bump] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    if (!snap || !revision) return;
    let disposed = false;
    async function discover() {
      for (const { name } of snap.rows) {
        if (disposed) return;
        let options;
        try {
          const { providers } = await rpc("model.options", {
            profile: name,
            explicit_only: false,
          });
          options = new Map();
          for (const row of providers) {
            if (!row.slug || row.authenticated === false) continue;
            const disabled = new Set(
              Array.isArray(row.unavailable_models)
                ? row.unavailable_models
                : [],
            );
            const ids = new Set(
              (row.models || []).filter(
                (id) => typeof id === "string" && id && !disabled.has(id),
              ),
            );
            if (ids.size) options.set(row.slug, ids);
          }
        } catch {
          options = null;
        }
        if (!disposed) setCatalog((prev) => new Map(prev).set(name, options));
      }
    }
    discover();
    return () => {
      disposed = true;
    };
  }, [revision]);
  const waiting = picked.filter((n) => !catalog.has(n)),
    failed = picked.filter((n) => catalog.get(n) === null);
  const common = React.useMemo(() => {
    const sets = picked.map((n) => catalog.get(n));
    const result = new Map();
    if (!sets.length || sets.some((x) => !x)) return result;
    for (const [slug, models] of sets[0]) {
      const ids = [...models].filter((id) =>
        sets.every((s) => s.get(slug)?.has(id)),
      );
      if (ids.length) result.set(slug, ids);
    }
    return result;
  }, [picked, catalog]);
  const models = common.get(provider) || [];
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
      bump();
      updatePicked((previous) =>
        snap
          ? previous.filter((n) => s.rows.some((r) => r.name === n))
          : s.rows.map((r) => r.name),
      );
      setCatalog(new Map());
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
  const dropdown = (
    id,
    label,
    value,
    onChange,
    options,
    empty,
    disabled = false,
  ) =>
    h(
      "label",
      { style: { display: "grid", gap: 7, flex: "1 1 180px", minWidth: 0 } },
      h("span", { style: muted }, label),
      h(
        "select",
        {
          id,
          value,
          onChange: (e) => onChange(e.target.value),
          disabled: busy || disabled,
          style: { ...control, width: "100%", opacity: disabled ? 0.55 : 1 },
        },
        h("option", { value: "" }, empty),
        ...options.map((v) => h("option", { value: v, key: v }, v)),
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
            dropdown(
              "am-provider",
              "Provider",
              provider,
              (v) => {
                P(v);
                M("");
                setMsg("");
              },
              [...common.keys()],
              waiting.length
                ? t("Detecting…", "自动识别中…")
                : t("Keep current", "保持不变"),
              !common.size,
            ),
            dropdown(
              "am-model",
              "Model",
              model,
              (v) => {
                M(v);
                setMsg("");
              },
              models,
              provider
                ? t("Select a model", "请选择模型")
                : t("Select provider first", "请先选择服务商"),
              !provider,
            ),
            dropdown(
              "am-effort",
              t("Reasoning", "推理等级"),
              effort,
              (v) => {
                E(v);
                setMsg("");
              },
              levels,
              t("Keep current", "保持不变"),
              !picked.length,
            ),
          ),
          h(
            "p",
            { style: { ...muted, margin: "16px 0" } },
            !picked.length
              ? t("Select at least one agent.", "请先选择 Agent。")
              : failed.length
                ? t("Inventory unavailable: ", "未能获取模型列表：") +
                  failed.join(", ")
                : waiting.length
                  ? t(
                      `Detecting options · ${picked.length - waiting.length}/${picked.length}`,
                      `正在自动识别模型 · ${picked.length - waiting.length}/${picked.length}`,
                    )
                  : !common.size
                    ? t(
                        "No common models. Select fewer agents or change reasoning only.",
                        "暂无共同模型，请减少勾选的 Agent，或仅修改推理等级。",
                      )
                    : t(
                        "Only providers and models listed for every selected agent are shown. Leave both unchanged to edit reasoning alone.",
                        "仅显示所选 Agent 共有的服务商及模型。保持前两项不变可单独调整推理等级。",
                      ),
          ),
          btn(
            t(
              `Apply to ${picked.length} agents`,
              `应用到所选 ${picked.length} 个 Agent`,
            ),
            () => save(picked, patch),
            !picked.length ||
              (!provider && !effort) ||
              (!!provider && !models.includes(model)),
            true,
          ),
        ),
    ),
  );
}
export default {
  id: "agent-models",
  name: "Agent Models",
  description: "Batch edit provider, model and reasoning for selected agents",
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
            "批量",
            "推理",
          ],
          run: () => host.navigate(path),
        },
      },
    ]);
  },
};
