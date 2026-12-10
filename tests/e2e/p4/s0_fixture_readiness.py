"""Fail closed before S0 POSTs unless a run-specific fixture is ready.

DNS is checked in an independent process in the Gateway Pod. It does not inspect
or clear the running Gateway workers' DNS cache and is not a privacy verdict.
"""
import argparse
import ipaddress
import json
import re
import subprocess

from s0_collect_observations import command, validate_scope, verify_gateway_identity

NAMESPACE = "agent-mcp-e2e-demo"
PORTS = {8080, 8081, 8082}


def service_name(run_id):
    if not isinstance(run_id, str) or not re.fullmatch(r"[a-f0-9]{32}", run_id):
        raise ValueError("s0_run_required")
    return "e2e-s0-fixture-" + run_id


def require(condition):
    if not condition:
        raise ValueError("s0_fixture_readiness_unconfirmed")


def verify_fixture_readiness(gateway, fixture, *, runner=command, identity_reader=verify_gateway_identity):
    report = {"verified": False, "stage": "scope", "scope":
              "Service/Pod/EndpointSlice and same-Pod OS/default Kong DNS client; independent process cache only"}
    try:
        prefix = validate_scope(gateway)
        name = service_name(fixture["run_id"])
        require(fixture["service"] == name)
        require(re.fullmatch(r"e2e-s0-fixture-[a-z0-9-]+", fixture["pod"]))
        for key in ("service_uid", "pod_uid"):
            require(re.fullmatch(r"[a-f0-9-]{36}", fixture[key]))
        require(re.fullmatch(r"[^\s]+@sha256:[a-f0-9]{64}", fixture["image"]))
        before = identity_reader(gateway)
        require(before["verified"])

        def read(args):
            code, raw = runner(prefix + args)
            require(code == 0 and len(raw) <= 262144)
            return json.loads(raw)

        report["stage"] = "service"
        service = read(["get", "service", name, "-o=json"])
        require(service["metadata"]["uid"] == fixture["service_uid"])
        require(service["metadata"]["labels"]["e2e-run"] == fixture["run_id"])
        require(service["spec"].get("type", "ClusterIP") == "ClusterIP")
        address = str(ipaddress.ip_address(service["spec"]["clusterIP"]))
        require({p["port"] for p in service["spec"]["ports"]} == PORTS)
        report["stage"] = "pod"
        pod = read(["get", "pod", fixture["pod"], "-o=json"])
        require(pod["metadata"]["uid"] == fixture["pod_uid"] and not pod["metadata"].get("deletionTimestamp"))
        require(pod["metadata"]["labels"]["e2e-run"] == fixture["run_id"])
        require(len(pod["spec"]["containers"]) == 1 and pod["spec"]["containers"][0]["image"] == fixture["image"])
        require(all(pod["metadata"]["labels"].get(k) == v for k, v in service["spec"]["selector"].items()))
        require(bool(service["spec"]["selector"]))
        require(any(c["type"] == "Ready" and c["status"] == "True" for c in pod["status"]["conditions"]))
        report["stage"] = "endpoints"
        slices = read(["get", "endpointslice", "-l", "kubernetes.io/service-name=" + name, "-o=json"])
        endpoints = [e for s in slices["items"] for e in s.get("endpoints", [])]
        require(bool(endpoints))
        require(all(e.get("targetRef", {}).get("uid") == fixture["pod_uid"] and
                    e.get("conditions", {}).get("ready") is True and
                    pod["status"]["podIP"] in e.get("addresses", []) for e in endpoints))
        require({p["port"] for s in slices["items"] for p in s.get("ports", [])} == PORTS)
        fqdn = name + "." + NAMESPACE + ".svc.cluster.local"
        remote = prefix + ["exec", gateway["pod"], "-c", gateway["container"], "--"]
        report["stage"] = "os_dns"
        code, raw = runner(remote + ["getent", "ahostsv4" if ipaddress.ip_address(address).version == 4 else "ahostsv6", fqdn])
        require(code == 0 and 0 < len(raw) < 8192)
        addresses = {line.split()[0] for line in raw.decode().splitlines() if line.split()}
        require(addresses == {address})
        report["stage"] = "kong_dns"
        script = ('local j=require("cjson.safe");local d=require("kong.tools.dns")('
                  '{dns_hostsfile="/etc/hosts",dns_order={"LAST","SRV","A","CNAME"},'
                  'dns_error_ttl=1,dns_not_found_ttl=30,dns_stale_ttl=3600,dns_cache_size=10000,dns_no_sync=false});'
                  'local ip,port=d.toip(' + json.dumps(fqdn) + ',8080);'
                  'print(j.encode({ip=ip,port=ip and port or nil}));if not ip then ngx.exit(1) end')
        code, raw = runner(remote + ["resty", "-e", script])
        require(code == 0 and len(raw) < 8192)
        resolved = json.loads(raw)
        require(resolved.get("ip") == address and resolved.get("port") == 8080)
        report["stage"] = "identity_after"
        after = identity_reader(gateway)
        require(after["verified"] and before["restart_count"] == after["restart_count"])
        report.update(verified=True, stage="ready", service=name, service_uid=fixture["service_uid"],
                      pod_uid=fixture["pod_uid"], cluster_ip=address, fqdn=fqdn)
    except (OSError, ValueError, TypeError, KeyError, IndexError, UnicodeError, RecursionError, subprocess.SubprocessError):
        report["reason"] = "s0_fixture_readiness_unconfirmed"
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    parser.add_argument("--execute", action="store_true", help="read Kubernetes metadata and perform same-Pod DNS queries only")
    args = parser.parse_args()
    try:
        with open(args.config, encoding="utf-8") as source:
            config = json.load(source)
        fixture = config["fixture"]
        require(config["run_id"] == fixture["run_id"])
        name = service_name(config["run_id"])
        if args.execute:
            report = verify_fixture_readiness(config["gateway"], fixture)
        else:
            report = {"mode": "describe", "service": name, "read_connections": False, "business_posts": 0}
        print(json.dumps(report))
        if args.execute and not report["verified"]:
            raise SystemExit(2)
    except (OSError, ValueError, TypeError, KeyError):
        print(json.dumps({"verified": False, "reason": "s0_fixture_readiness_config_invalid"}))
        raise SystemExit(1)


if __name__ == "__main__":main()
