import * as React from "react";
import {
  host,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  PALETTE_AREA,
} from "@hermes/plugin-sdk";
const h = React.createElement;
const mainProfile = "default";

function connection() {
  const id = host.state.connectionId?.get() || host.activeConnectionId?.();
  if (!id) throw Error("No active Hermes connection. Reconnect and refresh.");
  return id;
}

function rpc(method, params) {
  const connectionId = connection();
  return host.requestProfile({
    connectionId, mode: connectionId === "local" ? "local" : "remote",
    profile: mainProfile, targetProfile: mainProfile,
  }, method, params);
}

// ctx.rest follows the focused chat. Use the Desktop authenticated transport
// for this one fixed endpoint, keeping the active connection and the original
// server-side token, path and credential checks.
function requestSettings(body) {
  const desktop = window.hermesDesktop;
  if (!desktop?.api) throw Error("Hermes Desktop API unavailable.");
  return desktop.api({
    connectionId: connection(), profile: mainProfile,
    path: "/api/plugins/agent-models/settings", method: "POST",
    body, timeoutMs: 30000,
  });
}

const levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
const effortNames = {
  none: "Thinking off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
  persistent: "Persistent",
};
function offered(caps) {
  if (caps?.reasoning === false) return [];
  return levels.filter((v) =>
    v === "none"
      ? caps?.can_disable_reasoning !== false
      : (v !== "persistent" || caps?.persistent_reasoning === true) &&
        (!caps?.reasoning_efforts?.length ||
          caps.reasoning_efforts.includes(v)),
  );
}
function allowedFor(entry, model) {
  const caps = entry?.caps;
  return offered(caps?.[model] ?? caps?.[model.replace(/-900k$/i, "")]);
}
// Sessionless desktops cannot run a chat command. Re-check the saved route and
// the gateway's explicit capability before allowing a persistent config write.
async function verifyPersistent(name, next) {
  const saved = await rpc("profiles.describe", { name });
  if (
    saved.name !== name ||
    saved.model.provider !== next.provider ||
    saved.model.default !== next.model
  )
    throw Error("Model changed. Refresh first.");
  const inventory = await rpc("model.options", {
    profile: name,
    refresh: true,
  });
  const row = inventory.providers.find(
    (r) => (r.slug === next.provider || r.aliases?.includes(next.provider)) && r.is_current === true,
  );
  if (
    !row ||
    row.authenticated === false ||
    inventory.model !== next.model ||
    !row.models.includes(next.model) ||
    row.unavailable_models?.includes(next.model) ||
    !allowedFor({ caps: row.capabilities || {} }, next.model).includes(
      "persistent",
    )
  )
    throw Error("Persistent is not available on this route.");
}

async function readAgent({ name, path, is_default, provider, model }) {
  const [detail, { effort, explicit }] = await Promise.all([
    provider && model ? null : rpc("profiles.describe", { name }),
    settings({ name, path }),
  ]);
  if (detail) {
    if (detail.name !== name) throw Error("Profile mismatch: " + name);
    provider = detail.model.provider;
    model = detail.model.default;
  }
  return { name, path, provider, model, effort, explicit, main: is_default === true || name === "default" };
}

async function load(names) {
  const { profiles, install_id } = await rpc("profiles.list", { include_sessions: false });
  const targets = names ? profiles.filter(p => names.includes(p.name)) : profiles;
  return { id: install_id, rows: await Promise.all(targets.map(readAgent)) };
}

async function modelChoices(profile, refresh) {
  const { providers } = await rpc("model.options", { profile, explicit_only: true, refresh });
  const choices = new Map();
  for (const p of providers) {
    if (!p.slug || p.authenticated === false) continue;
    const models = new Set();
    for (const model of p.models || []) {
      if (typeof model !== "string" || !model || p.unavailable_models?.includes(model)) continue;
      models.add(model);
    }
    if (models.size) choices.set(p.slug, {
      label: p.slug, models,
    });
  }
  return choices;
}

async function settings({ name, path }, edits = {}) {
  const result = await requestSettings({ name, path, ...edits });
  if (!levels.includes(result?.effort) || result.error) throw Error(result?.error || "Could not read reasoning");
  return result;
}

async function changeModel(row, { provider, model }) {
  if (row.provider === provider && row.model === model) return "Unchanged";
  if (!row.main) await settings(row, { provider });
  const result = await rpc("profiles.configure", { name: row.name, provider, model });
  if (result.confirm_required) throw Error("Confirm in Hermes model settings first");
  if (!result.applied?.model) throw Error("Model change refused");
  // Hermes rebuilds the model block on switch. Restore the member's key reference.
  if (!row.main) await settings(row, { provider });
  return "Saved";
}

async function apply(row, target, effort) {
  let status = target ? await changeModel(row, target) : "Unchanged";
  if (effort && (row.effort !== effort || !row.explicit)) {
    if (effort === "persistent") await verifyPersistent(row.name, target || row);
    const saved = await settings(row, { effort });
    if (!saved.explicit || saved.effort !== effort) throw Error("Reasoning not saved");
    status = "Saved";
  }
  return status;
}

// Reuse the main profile's catalog for quick page revisits. Refresh bypasses it.
let catalogCache;
function catalogFor(id, main, force) {
  const key = JSON.stringify([id, main.name, main.path]);
  if (!force && catalogCache?.key === key && Date.now() < catalogCache.until)
    return catalogCache.pending;
  const pending = modelChoices(main.name, force);
  catalogCache = { key, pending, until: Date.now() + 60000 };
  pending.catch(() => {
    if (catalogCache?.pending === pending) catalogCache = null;
  });
  return pending;
}

function Picker({ choices, selected, reasoning = false, value, onPick, busy, loading, control }) {
  // Composite translucent theme colors over an opaque system surface.
  const base = "var(--ui-bg-primary, Canvas)";
  const surface = `linear-gradient(${base}, ${base}) Canvas`;
  const tint = "color-mix(in srgb, currentColor 9%, transparent)";
  const [step, setStep] = React.useState("");
  const [provider, setProvider] = React.useState("");
  const label = reasoning ? "Reasoning" : "Provider / Model";
  const trigger = React.useRef(null);
  const popup = React.useRef(null);
  const entry = choices.get(provider);
  const disabled = busy || !selected.length || selected.some(row => row.failed) ||
    (!reasoning && (loading || !choices.size));
  const hint = !selected.length ? "Select agents first"
    : !reasoning && loading ? "Loading models…"
    : !reasoning && !choices.size ? "No available models" : "Select " + label.toLowerCase();
  const summary = reasoning ? effortNames[value.effort]
    : [value.provider, value.model].filter(Boolean).join(" / ");

  function open() {
    if (popup.current.matches(":popover-open")) return popup.current.hidePopover();
    const rect = trigger.current.getBoundingClientRect();
    const el = popup.current;
    setProvider("");
    setStep(reasoning ? "Reasoning" : "Provider");
    const above = rect.top > innerHeight - rect.bottom;
    Object.assign(el.style, {
      left: rect.left + "px", width: rect.width + "px",
      top: above ? "auto" : rect.bottom + 5 + "px",
      bottom: above ? innerHeight - rect.top + 5 + "px" : "auto",
      maxHeight: Math.min(360, (above ? rect.top : innerHeight - rect.bottom) - 16) + "px",
    });
    el.showPopover();
  }
  React.useEffect(() => {
    const el = popup.current;
    if (step && el?.matches(":popover-open")) {
      el.scrollTop = 0;
      el.querySelector("[data-choice]")?.focus({ preventScroll: true });
    }
  }, [step, provider]);

  function finish(next) {
    onPick(next);
    popup.current.hidePopover();
    trigger.current.focus({ preventScroll: true });
  }
  function option(id, title, click) {
    return h("button", {
      key: id, type: "button", "data-choice": true, onClick: click,
      style: { ...control, width: "100%", textAlign: "left", border: 0,
        background: "transparent", overflowWrap: "anywhere", cursor: "pointer" },
    }, title);
  }
  const items = [];
  if (step === "Provider") {
    for (const [id, item] of choices) items.push(option(id, item.label + "  ›", () => {
      setProvider(id);
      setStep("Model");
    }));
  } else if (step === "Model" && entry) {
    for (const id of entry.models)
      items.push(option(id, id, () => finish({ provider, model: id })));
  } else if (step === "Reasoning") {
    for (const level of levels)
      items.push(option(level, effortNames[level], () => finish({ ...value, effort: level })));
  }
  return h("div", { style: { flex: reasoning ? "1 1 170px" : "2 1 260px", minWidth: 0 } },
    h("button", {
      ref: trigger, type: "button", disabled, onClick: open, "aria-haspopup": "dialog",
      "aria-label": label + " · " + (summary || hint),
      style: { ...control, background: surface, opacity: 1, width: "100%", display: "flex", justifyContent: "space-between",
        gap: 8, textAlign: "left", cursor: disabled ? "not-allowed" : "pointer",
        color: summary && !disabled ? "inherit" : "var(--ui-text-tertiary, color-mix(in srgb, currentColor 58%, transparent))",
        ...(disabled && { borderStyle: "dashed",
          background: `linear-gradient(${tint}, ${tint}), ${surface}` }),
      },
    }, h("span", { style: { overflowWrap: "anywhere" } }, summary || hint), "⌄"),
    h("div", {
      ref: popup, popover: "auto", role: "dialog", "aria-label": step, className: "agent-model-picker",
      onToggle: e => { if (!e.currentTarget.matches(":popover-open")) setStep(""); },
      onKeyDown: e => {
        const buttons = [...e.currentTarget.querySelectorAll("button")];
        const index = buttons.indexOf(e.target);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          buttons[(index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
        }
      },
      style: { ...control, background: surface, opacity: 1, position: "fixed", inset: "auto", margin: 0, padding: 6,
        boxSizing: "border-box", overflow: "auto", color: "var(--ui-text-primary, CanvasText)",
        boxShadow: "0 6px 25px #0002" },
    },
      h("style", null, ".agent-model-picker button:is(:hover,:focus-visible){background:color-mix(in srgb,var(--ui-accent,Highlight) 14%,transparent)!important}"),
      step === "Model" && option("back", "‹ Back", () => {
        setProvider("");
        setStep("Provider");
      }),
      h("strong", { style: { display: "block", padding: "8px 12px", overflowWrap: "anywhere" } },
        [entry?.label, step].filter(Boolean).join(" / ")),
      ...items,
    ),
  );
}

function Panel() {
  const [snapshot, setSnapshot] = React.useState(null);
  const [choices, setChoices] = React.useState(new Map());
  const [picked, setPicked] = React.useState([]);
  const [value, setValue] = React.useState({});
  const { provider, model, effort } = value;
  const [loading, setLoading] = React.useState(false);
  const generation = React.useRef(0);
  const [busy, setBusy] = React.useState(false);
  const [logs, setLogs] = React.useState([]);
  const logBox = React.useRef(null);
  function log(message) {
    const line = new Date().toLocaleTimeString() + "  " + message;
    setLogs(previous => [...previous.slice(-299), line]);
  }
  React.useEffect(() => {
    if (logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight;
  }, [logs]);
  const rows = snapshot?.rows || [];
  const entry = choices.get(provider);
  const target = entry?.models.has(model) ? { provider, model } : null;
  const selected = rows.filter(row => picked.includes(row.name));

  function selectAgents(names) {
    if (names.length && !choices.size && !loading) fetchChoices(snapshot, false);
    setPicked(names);
    setValue({});
  }

  async function run(action) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      log(error.message + " · Refresh to check the current configuration.");
    } finally {
      setBusy(false);
    }
  }

  function fetchChoices(data, force) {
    const main = data.rows.find(row => row.main);
    if (!main) return log("Main agent not found.");
    const version = generation.current;
    setLoading(true);
    catalogFor(data.id, main, force).then(options => {
      if (version !== generation.current) return;
      setChoices(options);
      log(options.size + " providers from " + main.name);
    }).catch(error => {
      if (version === generation.current) log("Model list failed: " + error.message);
    }).finally(() => {
      if (version === generation.current) setLoading(false);
    });
  }

  async function refresh(force = false) {
    const version = ++generation.current;
    selectAgents([]);
    setChoices(new Map());
    setLoading(false);
    setSnapshot(null);
    log("Loading agents via default…");
    try {
      const { profiles, install_id: id } = await rpc("profiles.list", { include_sessions: false });
      if (version !== generation.current) return;
      const data = { id, rows: profiles.map(p => ({
        ...p, main: p.is_default === true || p.name === "default", pending: true,
      })) };
      setSnapshot(data);
      log("Loaded " + profiles.length + " agents");
      if (force) fetchChoices(data, true);
      await Promise.all(profiles.map(async profile => {
        let row;
        try {
          row = await readAgent(profile);
        } catch (error) {
          if (version !== generation.current) return;
          log(profile.name + " · " + error.message);
          row = { ...profile, failed: true };
        }
        if (version !== generation.current) return;
        setSnapshot(current => ({
          ...current, rows: current.rows.map(item => item.name === row.name ? row : item),
        }));
      }));
    } catch (error) {
      if (version === generation.current) log("Loading failed: " + error.message);
    }
  }

  React.useEffect(() => {
    refresh();
    return () => { generation.current++; };
  }, []);

  function save() {
    return run(async () => {
      const edits = [target && provider + " / " + model, effort && effortNames[effort]];
      log("Applying to " + picked.length + " agents · " + edits.filter(Boolean).join(" · "));
      const before = await load(picked);
      if (!snapshot.id || before.id !== snapshot.id || selected.some(old => {
        const current = before.rows.find(row => row.name === old.name);
        return !current || current.path !== old.path || current.main !== old.main ||
          current.provider !== old.provider || current.model !== old.model || current.effort !== old.effort || current.explicit !== old.explicit;
      })) throw Error("Agent configuration changed");

      const results = new Map();
      for (const row of before.rows) {
        try {
          results.set(row.name, await apply(row, target, effort));
        } catch (error) {
          results.set(row.name, "Error: " + error.message);
        }
      }
      setValue({});
      const after = await load(picked);
      if (after.id !== snapshot.id) throw Error("Installation changed");
      const updated = new Map(after.rows.map(row => [row.name, row]));
      setSnapshot(current => ({ id: after.id, rows: current.rows.map(row => updated.get(row.name) || row) }));
      const report = selected.map(original => {
        const { name } = original;
        const row = updated.get(name);
        const status = results.get(name);
        if (status.startsWith("Error:")) return name + " · " + status;
        if (!row || row.path !== original.path || row.provider !== (target?.provider ?? original.provider) ||
            row.model !== (target?.model ?? original.model) || row.effort !== (effort || original.effort) ||
            (effort && !row.explicit))
          return name + " · Verification failed";
        return [name, status, row.provider + " / " + row.model, effortNames[row.effort]].join(" · ");
      });
      report.forEach(log);
    });
  }

  const control = {
    border: "1px solid var(--ui-stroke-secondary)", borderRadius: 8,
    padding: "8px 12px", background: "var(--ui-bg-primary, Canvas)", color: "inherit", font: "inherit",
  };
  const ready = rows.filter(row => !row.failed);
  return h("div", { style: { height: "100%", overflow: "auto" } },
    h("div", { style: { maxWidth: 850, margin: "auto", padding: "28px 5%" } },
      h("div", { style: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" } },
        h("h2", { style: { flex: 1 } }, "Agent Models"),
        h("button", { style: control, disabled: busy || picked.length === ready.length,
          onClick: () => selectAgents(ready.map(row => row.name)) }, "Select all"),
        h("button", { style: control, disabled: busy || !picked.length,
          onClick: () => selectAgents([]) }, "Deselect all"),
        h("button", { style: control, disabled: busy, onClick: () => refresh(true) }, "Refresh"),
      ),
      h("table", { style: { width: "100%", textAlign: "left", overflowWrap: "anywhere", tableLayout: "fixed" } },
        h("thead", null, h("tr", null,
          h("th", null, "Agent"), h("th", null, "Provider"),
          h("th", null, "Model"), h("th", null, "Reasoning"),
        )),
        h("tbody", null, ...rows.map(row => h("tr", { key: row.name },
          h("td", { style: { padding: "8px 0" } }, h("label", null, h("input", {
            type: "checkbox", checked: picked.includes(row.name), disabled: busy || row.failed,
            onChange: e => selectAgents(e.target.checked ? [...picked, row.name] : picked.filter(n => n !== row.name)),
          }), " ", row.name)),
          h("td", null, row.provider || "—"), h("td", null, row.model || "—"),
          h("td", null, row.pending ? "Loading…" : row.failed ? "Unavailable" : effortNames[row.effort] + (row.explicit ? "" : " (default)")),
        ))),
      ),
      h("div", { style: { display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap", alignItems: "end" } },
        h(Picker, { choices, selected, value, busy, loading, control,
          onPick: next => setValue({ ...next, effort }) }),
        h(Picker, { choices, selected, reasoning: true, value, onPick: setValue, busy, control }),
        h("button", {
          style: control, onClick: save, disabled: busy || !picked.length || selected.some(row => row.pending || row.failed) || (!target && !effort),
        }, "Apply (" + picked.length + ")"),
      ),
      h("div", { style: { display: "flex", alignItems: "center", gap: 10, margin: "24px 0 8px" } },
        h("strong", { style: { flex: 1 } }, "Execution log"),
        busy && h("span", { role: "status" }, "Working…"),
        h("button", { style: control, disabled: busy || !logs.length, onClick: () => setLogs([]) }, "Clear"),
      ),
      h("div", {
        role: "log", "aria-label": "Execution log", ref: logBox, tabIndex: 0,
        style: { ...control, height: 160, overflowY: "auto", whiteSpace: "pre-wrap",
          overflowWrap: "anywhere", font: "12px/1.7 ui-monospace, monospace" },
      }, logs.join("\n")),
    ),
  );
}

export default {
  id: "agent-models",
  name: "Agent Models",
  description: "Change models and reasoning for selected agents",
  register(ctx) {
    const path = "/agent-models",
      label = "Agent Models";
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
          keywords: ["Agent Models", "model", "provider"],
          run: () => host.navigate(path),
        },
      },
    ]);
  },
};
