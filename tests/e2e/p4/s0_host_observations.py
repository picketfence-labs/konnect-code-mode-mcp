"""Opt-in, read-only S0 host observations. Never changes or arms a runtime."""
import argparse
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat
import subprocess

from s0_collect_observations import (REQUIRED_PLANES, access_correlation, parse_time, unknown,
                                     validate_scope, verify_gateway_identity)
from s0_fixtures import CREDENTIAL_SENTINELS, PII_SENTINELS
from s0_observer import inspect_payload, summarize_coverage

GATEWAY_ID = "98e968c4-c129-4af2-9cea-5058373c3c86"
HOST_PLANES = ("dp_access", "dp_error", "konnect_analytics")
LIMIT = 1048576


def read(runner, argv, *, env=None, limit=LIMIT, input_data=None):
    code, raw = runner(argv, env=env, input_data=input_data)
    if code or not isinstance(raw, bytes) or len(raw) >= limit:
        raise ValueError("host_read_failed_or_truncated")
    return raw


def read_json(runner, argv, *, env=None):
    return json.loads(read(runner, argv, env=env))


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate_log_field")
        result[key] = value
    return result


def scan_node_file(raw, start, end, credentials, access_args):
    """The caller must separately bind the source and exclude rotations."""
    rows = {"stdout": [], "stderr": []}
    texts = []
    if not raw or len(raw) >= LIMIT or not raw.endswith(b"\n"):
        raise ValueError("node_log_incomplete")
    for line in raw.splitlines():
        leak = inspect_payload(line, PII_SENTINELS, credentials, complete=False)
        if leak["status"] == "FAIL":
            # Never lose an observed leak because the containing record is malformed.
            return {name: {**leak, "scope": "leak in bound fresh container log file"}
                    for name in ("dp_access", "dp_error")}, {"source_leak": True}
        item = json.loads(line, object_pairs_hook=unique_object)
        if (not isinstance(item, dict) or set(item) != {"log", "stream", "time"}
                or item["stream"] not in rows or not isinstance(item["log"], str)
                or not isinstance(item["time"], str)):
            raise ValueError("node_log_format_unconfirmed")
        when = parse_time(item["time"])
        if start <= when <= end:
            rows[item["stream"]].append(line)
            if item["stream"] == "stdout":
                texts.append(item["log"].removesuffix("\n"))
    matches = access_correlation(texts, *access_args)
    planes = {}
    for stream, name in (("stdout", "dp_access"), ("stderr", "dp_error")):
        selected = b"\n".join(rows[stream])
        planes[name] = inspect_payload(selected, PII_SENTINELS, credentials,
                                      complete=bool(rows[stream] and matches == 1))
        planes[name]["scope"] = "bound Docker current-file stream/window; no rotations; not all sink retention"
    return planes, {"stdout_lines": len(rows["stdout"]), "stderr_lines": len(rows["stderr"]),
                    "access_matches": matches}


def node_observations(config, start, end, credentials, runner):
    scope, binding = config["gateway"], config["node_reader"]
    prefix = validate_scope(scope)
    gateway = read_json(runner, prefix + ["get", "pod", scope["pod"], "-o", "json"])
    if gateway["metadata"]["uid"] != scope["pod_uid"]:
        raise ValueError("gateway_uid_changed")
    created = parse_time(gateway["metadata"]["creationTimestamp"])
    if not 0 <= (start - created).total_seconds() <= 120:
        raise ValueError("fresh_gateway_log_source_required")
    containers = [c for c in gateway["spec"]["containers"] if c["name"] == scope["container"]]
    statuses = [c for c in gateway["status"]["containerStatuses"] if c["name"] == scope["container"]]
    if (len(containers) != 1 or len(statuses) != 1 or containers[0]["image"] != scope["image"]
            or statuses[0]["restartCount"] != 0):
        raise ValueError("gateway_container_changed")
    for name, value in (("KONG_PROXY_ACCESS_LOG", "/dev/stdout"), ("KONG_PROXY_ERROR_LOG", "/dev/stderr")):
        settings = [v for v in containers[0].get("env", []) if v["name"] == name]
        if len(settings) != 1 or settings[0].get("value") != value:
            raise ValueError("gateway_log_destination_unconfirmed")
    runtime, container_id = statuses[0]["containerID"].split("://", 1)
    if runtime != "docker" or not re.fullmatch(r"[a-f0-9]{64}", container_id):
        raise ValueError("docker_log_source_required")
    if (binding.get("namespace") != "observability" or binding.get("container") != "promtail"
            or not re.fullmatch(r"loki-promtail-[a-z0-9-]+", binding.get("pod", ""))):
        raise ValueError("dedicated_existing_reader_required")
    reader_prefix = ["kubectl", "--context", "minikube", "--namespace", "observability", "--request-timeout=8s"]
    reader = read_json(runner, reader_prefix + ["get", "pod", binding["pod"], "-o", "json"])
    candidate = [c for c in reader["spec"]["containers"] if c["name"] == "promtail"]
    if (reader["metadata"]["uid"] != binding["pod_uid"] or len(candidate) != 1
            or candidate[0]["image"] != binding["image"]
            or reader["spec"]["nodeName"] != gateway["spec"]["nodeName"]
            or reader["metadata"].get("deletionTimestamp")
            or not any(c["type"] == "Ready" and c["status"] == "True" for c in reader["status"]["conditions"])
            or not any(o.get("controller") is True and o.get("kind") == "DaemonSet"
                       and o.get("uid") == binding["daemonset_uid"] for o in reader["metadata"]["ownerReferences"])):
        raise ValueError("reader_identity_unconfirmed")
    mounts = [m for m in candidate[0].get("volumeMounts", [])
              if m["mountPath"] == "/var/lib/docker/containers" and m.get("readOnly") is True]
    if len(mounts) != 1 or not any(v["name"] == mounts[0]["name"]
                                 and v.get("hostPath", {}).get("path") == "/var/lib/docker/containers"
                                 for v in reader["spec"].get("volumes", [])):
        raise ValueError("existing_read_only_log_mount_required")
    directory = "/var/lib/docker/containers/" + container_id
    filename = container_id + "-json.log"
    execute = reader_prefix + ["exec", binding["pod"], "-c", "promtail", "--"]
    listing = execute + ["find", directory, "-maxdepth", "1", "-name", filename + "*", "-printf", "%f\n"]
    if read(runner, listing, limit=8192).decode().splitlines() != [filename]:
        raise ValueError("node_log_rotation_unconfirmed")
    raw = read(runner, execute + ["head", "-c", str(LIMIT), "--", directory + "/" + filename])
    if read(runner, listing, limit=8192).decode().splitlines() != [filename]:
        raise ValueError("node_log_rotated_during_read")
    after_reader = read_json(runner, reader_prefix + ["get", "pod", binding["pod"], "-o", "json"])
    after_gateway = read_json(runner, prefix + ["get", "pod", scope["pod"], "-o", "json"])
    if (after_reader["metadata"]["uid"] != binding["pod_uid"]
            or after_reader["metadata"].get("deletionTimestamp")
            or after_reader["status"].get("containerStatuses") != reader["status"].get("containerStatuses")
            or after_gateway["metadata"]["uid"] != scope["pod_uid"]
            or [c for c in after_gateway["status"]["containerStatuses"] if c["name"] == scope["container"]] != statuses):
        raise ValueError("log_source_changed_during_read")
    return scan_node_file(raw, start, end, credentials,
        (config.get("gateway_request_id"), config.get("request_path"), config.get("http_status")))


def analytics_observation(config, start, end, credentials, runner, environ):
    binding = config["analytics"]
    path = Path(binding["cli_path"])
    info = path.lstat()
    if (binding.get("gateway_id") != GATEWAY_ID or not stat.S_ISREG(info.st_mode)
            or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) & 0o022
            or not stat.S_IMODE(info.st_mode) & 0o100
            or hashlib.sha256(path.read_bytes()).hexdigest() != binding["cli_sha256"]):
        raise ValueError("analytics_cli_pin_required")
    env = dict(environ)
    token = env.get("KONNECT_PAT") or env.get("KONNECT_TOKEN")
    if not token:
        raise ValueError("host_analytics_auth_unavailable")
    env["KONGCTL_DEFAULT_KONNECT_PAT"] = token
    base = [str(path), "--profile", "default", "--log-file", "/dev/null", "--no-telemetry"]
    org = read_json(runner, base + ["get", "organization", "--region", "us", "-o", "json"], env=env)
    org = org.get("data", org) if isinstance(org, dict) else org
    org = org[0] if isinstance(org, list) and len(org) == 1 else org
    if not isinstance(org, dict) or org.get("id") != "29a9ced1-f8a8-49b1-92dc-39673d10bfcb":
        raise ValueError("analytics_org_mismatch")
    nodes = read_json(runner, base + ["get", "ai-gateway", "nodes", "--gateway-id", GATEWAY_ID,
                                    "--region", "us", "-o", "json"], env=env)
    nodes = nodes.get("data", nodes) if isinstance(nodes, dict) else nodes
    if not isinstance(nodes, list) or any(not isinstance(node, dict) for node in nodes):
        raise ValueError("analytics_nodes_malformed")
    serving = [n for n in nodes if n.get("id") == binding["node_id"] and n.get("hostname") == config["gateway"]["pod"]]
    if (len(serving) != 1 or serving[0].get("config_sync", {}).get("state") != "STATE_IN_SYNC"
            or serving[0].get("config_version") != binding["config_version"]
            or serving[0].get("compatibility_status", {}).get("state") != "COMPATIBILITY_STATE_FULLY_COMPATIBLE"):
        raise ValueError("analytics_node_binding_unconfirmed")
    first = start.replace(second=0, microsecond=0)
    last = end.replace(second=0, microsecond=0) + timedelta(minutes=1)
    body = {"datasource": "llm_usage", "metrics": ["ai_request_count", "total_tokens", "cost"],
            "dimensions": ["ai_gateway", "ai_gateway_data_plane_node"],
            "filters": [{"field": "ai_gateway", "operator": "in", "value": [GATEWAY_ID]},
                        {"field": "ai_gateway_data_plane_node", "operator": "in", "value": [binding["node_id"]]}],
            "time_range": {"type": "absolute", "start": first.isoformat(), "end": last.isoformat(), "tz": "Etc/UTC"},
            "limit": 10}
    # Stdin contains only the exact IDs/time/metric query, never any credential.
    raw = read(runner, base + ["api", "post", "/v2/metrics", "--base-url", "https://us.api.konghq.com",
                              "--body-file", "-", "-o", "json"], env=env, input_data=json.dumps(body).encode())
    scan = inspect_payload(raw, PII_SENTINELS, credentials, complete=False)
    if scan["status"] == "FAIL":
        scan["scope"] = "leak in US analytics response; payload omitted"
        return scan, {"exact_scope": False, "query_api_calls": 1, "business_gateway_posts": 0}
    result = json.loads(raw)
    rows, meta = result["data"], result["meta"]
    if not isinstance(rows, list) or not isinstance(meta, dict) or any(not isinstance(row, dict) for row in rows):
        raise ValueError("analytics_response_malformed")
    exact = (len(rows) == 1 and meta.get("truncated") is False and not meta.get("warnings")
             and parse_time(meta["start"]) == first and parse_time(meta["end"]) == last)
    event = rows[0].get("event", {}) if len(rows) == 1 else {}
    values = {key: event.get(key) for key in ("ai_request_count", "total_tokens", "cost")}
    valid_metrics = (type(values["ai_request_count"]) is int and values["ai_request_count"] > 0
                     and type(values["total_tokens"]) is int and values["total_tokens"] >= 0
                     and type(values["cost"]) in (int, float) and math.isfinite(values["cost"]) and values["cost"] >= 0)
    exact &= (event.get("ai_gateway") == GATEWAY_ID and event.get("ai_gateway_data_plane_node") == binding["node_id"]
              and valid_metrics)
    if scan["status"] != "FAIL":
        scan = inspect_payload(raw, PII_SENTINELS, credentials, complete=bool(exact))
    scan["scope"] = "US llm_usage exact Gateway/node and enclosing minute buckets; aggregate data only"
    return scan, {"row_count": len(rows), "metrics": values if valid_metrics else {},
                  "exact_scope": bool(exact), "query_api_calls": 1, "business_gateway_posts": 0}


def host_command(argv, *, env=None, input_data=None):
    result = subprocess.run(argv, input=input_data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            env=env, timeout=15, check=False)
    return result.returncode, result.stdout


def collect_host_observations(config, *, runner=host_command, environ=None):
    start, end = parse_time(config["window_start"]), parse_time(config["window_end"])
    now = datetime.now(timezone.utc)
    if (not re.fullmatch(r"[a-f0-9]{32}", config.get("run_id", ""))
            or not 0 <= (end - start).total_seconds() <= 600
            or (now - start).total_seconds() > 900 or (end - now).total_seconds() > 5):
        raise ValueError("bounded_current_host_observation_required")
    validate_scope(config["gateway"])
    from gateway_s0 import private_key
    credentials = (private_key(config["caller_key_file"]), private_key(config["hop_key_file"]), *CREDENTIAL_SENTINELS)
    identity_runner = lambda argv: runner(argv)
    before = verify_gateway_identity(config["gateway"], identity_runner)
    planes = {name: unknown() for name in HOST_PLANES}
    diagnostics = {}
    if before["verified"] and before["restart_count"] == 0:
        for phase in ("node_reader", "analytics"):
            if phase not in config:
                continue
            try:
                if phase == "node_reader":
                    observed, detail = node_observations(config, start, end, credentials, runner)
                    planes.update(observed)
                else:
                    observed, detail = analytics_observation(config, start, end, credentials, runner,
                                                            os.environ if environ is None else environ)
                    planes["konnect_analytics"] = observed
                diagnostics[phase] = detail
            except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError,
                    RecursionError, subprocess.SubprocessError):
                diagnostics[phase] = {"status": "UNCONFIRMED", "reason": "bounded_source_read_or_binding_failed"}
        after = verify_gateway_identity(config["gateway"], identity_runner)
        if not after["verified"] or after["restart_count"] != before["restart_count"]:
            for evidence in planes.values():
                if evidence["status"] == "PASS":
                    evidence.update(status="UNCONFIRMED", complete=False)
            diagnostics["identity_stable"] = False
        else:
            diagnostics["identity_stable"] = True
    return {"schema": "e2e.s0-host-observation/v1", "run_id": config["run_id"], "identity": before,
            "window_start": config["window_start"], "window_end": config["window_end"],
            "gateway_request_id": config.get("gateway_request_id"), "request_path": config.get("request_path"),
            "http_status": config.get("http_status"),
            "diagnostics": diagnostics, "planes": planes, "coverage": summarize_coverage(HOST_PLANES, planes),
            "full_s0_acceptance": "NOT_EVALUATED", "gateway_posts": 0, "runtime_mutations": 0}


def merge_host_observations(harness, host):
    """Produce a new report without changing the original harness result."""
    from gateway_s0 import recipe, exercised_planes
    identity = harness.get("observations", {}).get("identity", {})
    if (harness.get("schema") != "e2e.s0-gateway-case/v1"
            or harness.get("execution_kind") != "real-gateway-target"
            or harness.get("behavior_status") != "PASS" or harness.get("gateway_posts") != 1
            or host.get("schema") != "e2e.s0-host-observation/v1"
            or harness.get("run_id") != host.get("run_id")
            or any(harness.get(key) != host.get(key) for key in ("window_start", "window_end", "gateway_request_id", "http_status"))
            or host.get("request_path") != recipe(harness["case"])["path"]
            or identity.get("verified") is not True or host["identity"].get("verified") is not True
            or any(identity.get(key) != host["identity"].get(key) for key in ("pod_uid", "image"))
            or host.get("diagnostics", {}).get("identity_stable") is not True):
        raise ValueError("host_harness_binding_mismatch")
    required = exercised_planes(harness["case"])
    if "pii_output" not in required:
        skipped = harness.get("unexercised_planes", {}).get("pii_output")
        plane = harness.get("planes", {}).get("pii_output", {})
        if (skipped != "2.3.3 tool-only content:null; no tool-argument sanitization proof"
                or harness.get("fixture_counts", {}).get("rpc_calls", {}).get("output") != 0
                or plane.get("status") != "UNCONFIRMED" or plane.get("scanned_bytes") != 0):
            raise ValueError("tool_output_unexercised_proof_missing_or_conflicting")
    result = deepcopy(harness)
    result["schema"] = "e2e.s0-host-integrated/v1"
    result["original_harness_privacy_coverage"] = deepcopy(harness["privacy_coverage"])
    result["host_observations"] = deepcopy(host)
    for name in HOST_PLANES:
        if result["planes"].get(name, {}).get("status") != "FAIL":
            result["planes"][name] = deepcopy(host["planes"][name])
    result["privacy_coverage"] = summarize_coverage(required, result["planes"])
    result["s0_acceptance"] = "NOT_EVALUATED"
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--harness-report", help="merge the same run into a new report; original is never changed")
    args = parser.parse_args()
    try:
        config = json.loads(Path(args.config).read_text())
        if not args.execute:
            report = {"schema": "e2e.s0-host-observation/describe", "connections": False,
                      "planes": list(HOST_PLANES), "gateway_posts": 0, "runtime_mutations": 0}
        else:
            harness = json.loads(Path(args.harness_report).read_text()) if args.harness_report else None
            if harness is not None and (harness.get("behavior_status") != "PASS"
                                        or harness.get("execution_kind") != "real-gateway-target"):
                raise ValueError("successful_real_harness_required_before_host_reads")
            report = collect_host_observations(config)
            if harness is not None:
                report = merge_host_observations(harness, report)
        print(json.dumps(report))
        if args.execute and report.get("coverage", report.get("privacy_coverage", {})).get("status") != "PASS":
            raise SystemExit(2)
    except (OSError, ValueError, TypeError, KeyError, RecursionError, subprocess.SubprocessError):
        print(json.dumps({"status": "UNCONFIRMED", "reason": "host_observation_configuration_or_read_failed"}))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
