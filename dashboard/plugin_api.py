"""Agent Models: profile-scoped persistence. Never return credentials or raw errors."""

import re
from pathlib import Path

from dotenv import dotenv_values
from fastapi import APIRouter, Request
from hermes_cli.auth import PROVIDER_REGISTRY
from hermes_cli.config import save_env_value
from hermes_cli.config_store import ConfigStore
from hermes_constants import (
    get_default_hermes_root,
    get_process_hermes_home,
    parse_reasoning_effort,
)
from tui_gateway.launch_profile_policy import profile_config_scope

router = APIRouter()
LEVELS = {
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
    "persistent",
}


class Refused(Exception):
    pass


def check(ok, message):
    if not ok:
        raise Refused(message)


def home_for(root, name, path):
    check(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", name), "Invalid agent")
    home = root if name == "default" else root / "profiles" / name
    check(
        home.resolve(strict=True) == home == Path(path).resolve()
        and (home / "config.yaml").is_file(),
        "Agent path mismatch",
    )
    for filename in ("config.yaml", ".env"):
        file = home / filename
        check(
            not file.is_symlink()
            and (not file.exists() or (file.is_file() and file.stat().st_nlink == 1)),
            "Unsafe profile file",
        )
    return home


def env(home):
    return dotenv_values(home / ".env", interpolate=False)


def sync(root, home, slug, store):
    check(re.fullmatch(r"[a-zA-Z0-9_-]+", slug), "Unsupported provider ID")
    source = ConfigStore(root).read_unbuffered()
    target = store.read_unbuffered()
    block = (source.get("providers") or {}).get(slug)
    existing = (target.get("providers") or {}).get(slug)
    registry = PROVIDER_REGISTRY.get(slug)
    keys = tuple(registry.api_key_env_vars) if registry else ()
    if slug == "openrouter":
        keys = ("OPENROUTER_API_KEY",)
    update = {}
    if block:
        url = block.get("base_url")
        key = block.get("key_env")
        check(
            url
            and not block.get("api_key")
            and not block.get("headers")
            and not block.get("default_headers"),
            "Use a named provider with a key_env reference and no private headers",
        )
        if existing:
            check(
                existing.get("base_url") == url
                and existing.get("key_env") == key
                and not existing.get("api_key"),
                "Provider endpoint or credential reference differs",
            )
        else:
            update["providers." + slug] = {
                k: v
                for k, v in block.items()
                if k
                in (
                    "name",
                    "base_url",
                    "key_env",
                    "models",
                    "model",
                    "api_mode",
                    "discover_models",
                    "context_length",
                )
            }
        if key:
            check(
                re.fullmatch(r"[A-Z][A-Z0-9_]*_API_KEY", key),
                "Unsupported provider key reference",
            )
            keys = (key,)
    else:
        check(not existing, "Target has a custom provider with this ID")
        check(
            registry or keys or slug in ("openai-codex", "nous", "ollama", "lmstudio"),
            "Unknown provider",
        )
        url = (
            registry.inference_base_url if registry else "https://openrouter.ai/api/v1"
        )
    model = target.get("model") or {}
    if isinstance(model, dict) and model.get("provider") == slug:
        check(
            not model.get("base_url")
            or model["base_url"].rstrip("/") == url.rstrip("/"),
            "Model endpoint differs",
        )
        if block and block.get("key_env"):
            check(
                not model.get("api_key") and model.get("key_env") in (None, "", key),
                "Model credential differs",
            )
            if model.get("key_env") != key:
                update["model.key_env"] = key
    src, dst = env(root), env(home)
    if registry and registry.base_url_env_var and keys:
        check(
            not dst.get(registry.base_url_env_var)
            or dst[registry.base_url_env_var] == src.get(registry.base_url_env_var),
            "Agent endpoint override differs",
        )
        check(
            not src.get(registry.base_url_env_var)
            or src.get(registry.base_url_env_var) == dst.get(registry.base_url_env_var),
            "Main endpoint override differs",
        )
    key = next((k for k in keys if src.get(k)), None)
    if keys and not key:
        check(
            any(dst.get(k) for k in keys)
            or (registry and registry.auth_type != "api_key"),
            "No local API key found; check provider access",
        )
    if key:
        check(
            not src[key].startswith("${"),
            "External credential references cannot be copied",
        )
        check(
            not any(dst.get(k) and dst[k] != src[key] for k in keys),
            "Existing agent key differs; not overwritten",
        )
    changed = bool(key and dst.get(key) != src[key])
    if update:
        store.patch_keys(set_keys=update)
        saved = store.read_unbuffered()
        for field, expected in update.items():
            group, name = field.split(".", 1)
            check(
                saved[group][name] == expected, "Provider settings failed verification"
            )
    if changed:
        save_env_value(key, src[key], env_path=home / ".env")
        check(env(home).get(key) == src[key], "Key failed verification")
    return {"synced": changed, "configured": bool(update), "verified": bool(key)}


@router.post("/settings")
def settings(body: dict, request: Request):
    if "effort" in body or "provider" in body:
        from hermes_cli.web_server import _require_token

        _require_token(request)
    try:
        root = get_default_hermes_root().resolve()
        check(
            get_process_hermes_home().resolve() == root,
            "Open Agent Models on the main machine",
        )
        home_for(root, "default", root)
        home = home_for(root, body["name"], body["path"])
        store = ConfigStore(home)
        result = {}
        with profile_config_scope(home):
            if body.get("provider") and home != root:
                result = sync(root, home, body["provider"], store)
            if "effort" in body:
                value = body["effort"]
                check(
                    value in LEVELS and parse_reasoning_effort(value) is not None,
                    "Unsupported reasoning level",
                )
                store.patch_keys(set_keys={"agent.reasoning_effort": value})
                check(
                    store.read_unbuffered()["agent"]["reasoning_effort"] == value,
                    "Reasoning not saved",
                )
            raw = (store.read("effective", on_error="raise").get("agent") or {}).get(
                "reasoning_effort"
            )
            parsed = parse_reasoning_effort(raw) if raw is not None else None
            effort = (
                "none"
                if raw is False or (parsed or {}).get("enabled") is False
                else (parsed or {}).get("effort") or "medium"
            )
            check(effort in LEVELS, "Unknown reasoning level")
            return dict(result, effort=effort, explicit=raw is not None)
    except Refused as exc:
        return {"error": str(exc)}
    except Exception:  # noqa: BLE001 - never forward credential-bearing exceptions to the UI
        return {
            "error": "Profile unavailable or change refused. Check permissions and refresh."
        }
