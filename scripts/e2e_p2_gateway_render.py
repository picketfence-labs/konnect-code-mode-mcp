#!/usr/bin/env python3
"""Render the dedicated DP from its own Konnect endpoints; never apply it."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
PROJECT = "agent-mcp-e2e-demo"


def endpoint_host(value, suffix):
    if not isinstance(value, str):
        raise ValueError("endpoint is missing")
    url = urlsplit(value)
    if (url.scheme != "https" or not url.hostname or not url.hostname.endswith(suffix)
            or url.username or url.password or url.query or url.fragment
            or url.path not in ["", "/"] or url.port not in [None, 443]):
        raise ValueError("unexpected Konnect endpoint")
    return url.hostname


def render(gateway, template):
    owner = gateway.get("managed_by") or {}
    labels = gateway.get("labels") or {}
    namespace = labels.get("KONGCTL-namespace") or owner.get("kongctl-namespace")
    if gateway.get("name") != PROJECT or namespace != PROJECT:
        raise ValueError("gateway is not the project-owned dedicated gateway")
    if gateway.get("deployment_type") != "hybrid" or gateway.get("konnect_managed") is not False:
        raise ValueError("expected a self-hosted hybrid gateway")
    endpoints = gateway.get("endpoints") or {}
    configuration = endpoint_host(endpoints.get("configuration"), ".cp.konghq.com")
    telemetry = endpoint_host(endpoints.get("telemetry"), ".tp.konghq.com")
    result = template.replace("__CONFIGURATION_HOST__", configuration).replace("__TELEMETRY_HOST__", telemetry)
    if "__CONFIGURATION_HOST__" in result or "__TELEMETRY_HOST__" in result:
        raise ValueError("unresolved endpoint placeholder")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gateway-json", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("choose a new output file")
    gateway = json.loads(args.gateway_json.read_text())
    template = (ROOT / "deploy/ai-gateway/e2e-ai-gateway.yaml.template").read_text()
    manifest = render(gateway, template)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x") as handle:
        handle.write(manifest)
    print(json.dumps({"namespace": PROJECT, "rendered": ["Deployment/e2e-ai-gateway", "Service/e2e-ai-gateway"],
                      "resource_mutations": 0, "provider_calls": 0}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
