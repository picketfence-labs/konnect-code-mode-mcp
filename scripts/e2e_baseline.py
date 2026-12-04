#!/usr/bin/env python3
"""Capture the E2E demo baseline without LLM calls or resource changes.

Only allowlisted metadata leaves the subprocess/HTTP boundary. Never collect
Secret values, environment variables, generated code, or customer records.
"""

import argparse
from collections import defaultdict
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import subprocess
import urllib.error
import urllib.request


ROOT = Path(__file__).resolve().parent.parent
EXPECTED_TOOLS = {"list_tools", "search", "get_schema", "execute"}


def command(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True, stderr=subprocess.DEVNULL, timeout=30)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rpc(url, method, params, request_id=None, session=None, protocol=None):
    body = {"jsonrpc": "2.0", "method": method, "params": params}
    if request_id is not None:
        body["id"] = request_id
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    if session:
        headers["Mcp-Session-Id"] = session
    if protocol:
        headers["MCP-Protocol-Version"] = protocol
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers)
    with urllib.request.urlopen(req, timeout=15) as response:
        raw = response.read(2_000_000).decode()
        if not raw.strip():
            return {}, response.headers.get("Mcp-Session-Id", session)
        if "text/event-stream" in response.headers.get("Content-Type", ""):
            messages = [json.loads(line[5:].strip()) for line in raw.splitlines() if line.startswith("data:")]
            result = next(item for item in messages if item.get("id") == request_id)
        else:
            result = json.loads(raw)
        if "error" in result:
            raise ValueError("JSON-RPC error")
        return result.get("result", {}), response.headers.get("Mcp-Session-Id", session)


def mcp_baseline(name):
    url = "http://localhost/mcp/" + name
    initialized, session = rpc(url, "initialize", {
        "protocolVersion": "2025-03-26", "capabilities": {},
        "clientInfo": {"name": "agent-mcp-e2e-baseline", "version": "1.0.0"},
    }, 1)
    protocol = initialized["protocolVersion"]
    rpc(url, "notifications/initialized", {}, session=session, protocol=protocol)
    listed, _ = rpc(url, "tools/list", {}, 2, session, protocol)
    tools = listed["tools"]
    names = sorted(tool["name"] for tool in tools)
    schema_hash = hashlib.sha256(json.dumps(tools, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return {"server": name, "protocol": protocol,
            "runtime_version": initialized["serverInfo"].get("version"),
            "tools": names, "tool_schema_sha256": schema_hash,
            "pass": set(names) == EXPECTED_TOOLS and not listed.get("nextCursor")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="read minikube metadata and localhost API/MCP")
    parser.add_argument("--output", type=Path, required=True, help="new JSON file; existing evidence is never overwritten")
    args = parser.parse_args()
    cities_path = ROOT / "mock-api/data/cities.json"
    temperatures_path = ROOT / "mock-api/data/temperatures.json"
    cities = json.loads(cities_path.read_text())
    temperatures = json.loads(temperatures_path.read_text())
    march = defaultdict(list)
    for row in temperatures:
        if row["month"] == 3:
            march[row["city_id"]].append(row["temp"])
    golden = sorted([{"city": city["city"], "mean": round(sum(march[city["id"]]) / len(march[city["id"]]), 2)}
                     for city in cities], key=lambda row: (-row["mean"], row["city"]))[:5]
    result = {
        "schema": "agent-mcp-e2e-baseline/v1", "observed_at": datetime.now(timezone.utc).isoformat(),
        "branch": command("git", "branch", "--show-current").strip(),
        "head": command("git", "rev-parse", "HEAD").strip(),
        "preserved_files": {name: digest(ROOT / name) for name in ["AGENTS.md", "docs/testing/troubleshooting-log.md"]
                            if (ROOT / name).is_file()},
        "weather_fixture": {"cities": len(cities), "temperatures": len(temperatures),
                            "cities_sha256": digest(cities_path), "temperatures_sha256": digest(temperatures_path),
                            "march_top5": golden},
        "mode": "live-read-only" if args.live else "offline", "checks": [],
        "limits": ["No LLM/provider calls", "No tools/call or customer records", "No resource mutation",
                   "MCP handshake is not an aggregate/API execution regression"],
    }
    if args.live:
        probes = {
            "deployments": lambda: command("kubectl", "--context", "minikube", "get", "deployments", "-A", "-o",
                "custom-columns=NS:.metadata.namespace,NAME:.metadata.name,READY:.status.readyReplicas,IMAGE:.spec.template.spec.containers[*].image"),
            "helm": lambda: [{k: release[k] for k in ["name", "namespace", "revision", "chart", "app_version", "status"]}
                             for release in json.loads(command("helm", "list", "--kube-context", "minikube", "-A", "--output", "json"))],
            "weather_health": weather_health,
            "weather_mcp": lambda: mcp_baseline("world-monthly-temperature"),
            "insurance_mcp": lambda: mcp_baseline("kong-insurance"),
        }
        for name, probe in probes.items():
            try:
                data = probe()
                result["checks"].append({"name": name, "pass": data.get("pass", True) if isinstance(data, dict) else True, "data": data})
            except (OSError, ValueError, KeyError, StopIteration, subprocess.SubprocessError) as exc:
                # Error messages may contain URLs or response bodies. Keep only the class.
                result["checks"].append({"name": name, "pass": False, "error_type": type(exc).__name__})
    result["all_requested_checks_passed"] = all(check["pass"] for check in result["checks"])
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(json.dumps({"output": str(args.output), "mode": result["mode"],
                      "checks": [{"name": c["name"], "pass": c["pass"]} for c in result["checks"]]}))
    return 0 if result["all_requested_checks_passed"] else 1


def weather_health():
    with urllib.request.urlopen("http://localhost/mock-api/health", timeout=10) as response:
        health = json.load(response)
    return {"status": health.get("status"), "cities": health.get("cities"),
            "temperatures": health.get("temperatures"),
            "pass": health == {"status": "ok", "cities": 100, "temperatures": 12000}}


if __name__ == "__main__":
    raise SystemExit(main())
