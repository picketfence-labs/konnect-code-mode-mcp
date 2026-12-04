#!/usr/bin/env python3
"""Preview/apply two repo-owned Grafana data sources, preserving the legacy default."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
UIDS = {"agent-mcp-e2e-loki", "agent-mcp-e2e-tempo"}


def base_url(value):
    parsed = urllib.parse.urlsplit(value)
    if (parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1"}
            or parsed.username or parsed.password or parsed.query or parsed.fragment
            or parsed.path.rstrip("/") != "/grafana"):
        raise argparse.ArgumentTypeError("use the local HTTP /grafana entry without credentials")
    return value.rstrip("/")


def request(base, path, method="GET", data=None):
    payload = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(base + path, data=payload, method=method,
                                 headers={"Content-Type": "application/json"})
    # Do not route local data or credentials through a host proxy.
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=10) as response:
        return json.load(response)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", type=base_url, default="http://localhost/grafana")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("choose a new receipt path")
    wanted = json.loads((ROOT / "config/observability/grafana-datasources.json").read_text())
    assert {item["uid"] for item in wanted} == UIDS
    before = request(args.base_url, "/api/datasources")
    original_defaults = sorted(item["uid"] for item in before if item.get("isDefault"))
    existing = {item["uid"]: item for item in before}
    actions = []
    # Check both ownership boundaries before changing either resource.
    for item in wanted:
        old = existing.get(item["uid"])
        if old and (old.get("jsonData", {}).get("demoProject") != "agent-mcp-e2e-demo"
                    or old.get("name") != item["name"] or old.get("url") != item["url"]):
            raise RuntimeError("data source ownership mismatch; no automatic adoption")
    for item in wanted:
        old = existing.get(item["uid"])
        same = old is not None and all(old.get(k) == v for k, v in item.items())
        action = "unchanged" if same else "update" if old else "create"
        if args.apply and not same:
            path = "/api/datasources/uid/" + item["uid"] if old else "/api/datasources"
            request(args.base_url, path, "PUT" if old else "POST", item)
        actions.append({"uid": item["uid"], "action": action})
    after = request(args.base_url, "/api/datasources") if args.apply else before
    assert original_defaults == sorted(item["uid"] for item in after if item.get("isDefault"))
    if args.apply:
        actual = {item["uid"]: item for item in after}
        assert all(all(actual[item["uid"]].get(k) == v for k, v in item.items()) for item in wanted)
    result = {"schema": "agent-mcp-e2e-p3-grafana/v1", "observed_at": datetime.now(timezone.utc).isoformat(),
              "applied": args.apply, "actions": actions, "legacy_default_preserved": True}
    with args.output.open("x") as handle:
        json.dump(result, handle, indent=2)
        handle.write("\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
