#!/usr/bin/env python3
"""Clone generated MCP/API into five labelled canary resources, then remove only those.

Runtime specs stay in memory. Existing credential references stay in their namespace.
Never serialize credentials or alter the original workload/selectors.
"""
import argparse
import copy
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import time

NS = "agent-mcp-e2e-demo"
SDK_IMAGE = "ghcr.io/open-telemetry/opentelemetry-operator/autoinstrumentation-python:0.66b2-6@sha256:077d9a66387e611aaa1a2165c987cd0935dfe23a309722d257bb5edad6f6a94c"
LABELS = {"demo.konghq.com/project": NS, "demo-phase": "p3-native"}
TARGETS = [("Instrumentation", NS, "p3-native-python"), ("Service", NS, "p3-native-api"),
           ("Pod", NS, "p3-native-api"), ("Service", "default", "p3-native-mcp"),
           ("Pod", "default", "p3-native-mcp")]


def kube(*args, document=None):
    return subprocess.check_output(["rtk", "kubectl", "--context", "minikube", *args],
        input=json.dumps(document) if document is not None else None,
        text=True, stderr=subprocess.PIPE, timeout=60)


def get(kind, ns, name):
    raw = kube("-n", ns, "get", kind, name, "--ignore-not-found", "-o", "json").strip()
    return json.loads(raw) if raw else None


def meta(name, namespace=NS):
    return {"name": name, "namespace": namespace, "labels": {**LABELS, "app": name}}


def env(container, values):
    container["env"] = [item for item in container.get("env", []) if item["name"] not in values]
    container["env"].extend({"name": k, "value": v} for k, v in values.items())


def source_spec(namespace, name, role):
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]{0,251}[a-z0-9]|[a-z0-9]", name):
        raise ValueError("source name must be a Kubernetes resource name")
    original = get("deployment", namespace, name)
    if not original:
        raise RuntimeError("source Deployment absent")
    spec = copy.deepcopy(original["spec"]["template"]["spec"])
    if len(spec["containers"]) != 1 or spec.get("hostNetwork") or spec.get("hostPID"):
        raise RuntimeError("unexpected source shape")
    if role == "context-mesh" and spec["containers"][0]["name"] != "mcp-server":
        raise RuntimeError("source is not the generated MCP container")
    for container in [*spec.get("initContainers", []), *spec["containers"]]:
        for item in container.get("env", []):
            if re.search("TOKEN|SECRET|PASSWORD|^PAT$|API_KEY", item["name"], re.I) and item.get("value"):
                raise RuntimeError("inline credential refused")
        if re.search(r"(?:kpat_|spat_)[A-Za-z0-9]{16,}", json.dumps(container)):
            raise RuntimeError("literal credential refused")
    if role == "insurance-api" and (spec.get("volumes") or spec.get("imagePullSecrets")
            or any(c.get("envFrom") or any(e.get("valueFrom") for e in c.get("env", [])) for c in spec["containers"])):
        raise RuntimeError("API has namespace-local dependencies; do not copy")
    selector = ",".join(f"{k}={v}" for k, v in original["spec"]["selector"]["matchLabels"].items())
    pods = json.loads(kube("-n", namespace, "get", "pods", "-l", selector, "-o", "json"))["items"]
    image_ids = {s["imageID"].removeprefix("docker-pullable://") for p in pods
                 for s in p.get("status", {}).get("containerStatuses", []) if s.get("ready")}
    if len(image_ids) != 1 or "@sha256:" not in next(iter(image_ids)):
        raise RuntimeError("source image digest is not uniquely verified")
    spec["containers"][0]["image"] = next(iter(image_ids))
    spec["containers"][0]["resources"] = {"requests": {"cpu": "50m", "memory": "128Mi"},
                                           "limits": {"cpu": "500m", "memory": "768Mi"}}
    env(spec["containers"][0], {"OTEL_SERVICE_NAME": role,
        "OTEL_RESOURCE_ATTRIBUTES": "project=" + NS,
        "OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_SERVER_REQUEST": "",
        "OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_SERVER_RESPONSE": "",
        "OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_CLIENT_REQUEST": "",
        "OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_CLIENT_RESPONSE": ""})
    spec["restartPolicy"] = "Never"
    spec["automountServiceAccountToken"] = False
    return spec


def documents(mcp_source, api_source):
    mcp_namespace, mcp_name = mcp_source.split("/", 1)
    api_namespace, api_name = api_source.split("/", 1)
    if mcp_namespace != "default" or api_namespace != "insurance":
        raise ValueError("use the approved default MCP and insurance API sources")
    mcp = source_spec(mcp_namespace, mcp_name, "context-mesh")
    api = source_spec(api_namespace, api_name, "insurance-api")
    env(mcp["containers"][0], {"PROPERTY_DASH_INSURANCE_DASH_PRODUCT_DASH_API_BASE_URL":
        "http://p3-native-api." + NS + ".svc.cluster.local:8000"})
    instrumentation = {"apiVersion": "opentelemetry.io/v1alpha1", "kind": "Instrumentation", "metadata": meta("p3-native-python"),
        "spec": {"exporter": {"endpoint": "http://e2e-alloy." + NS + ".svc.cluster.local:4318"},
                 "propagators": ["tracecontext", "baggage"], "sampler": {"type": "always_on"},
                 "python": {"image": SDK_IMAGE, "env": [{"name": k, "value": v} for k, v in {
                     "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf", "OTEL_METRICS_EXPORTER": "none",
                     "OTEL_LOGS_EXPORTER": "none", "OTEL_BSP_SCHEDULE_DELAY": "500",
                     "OTEL_BSP_MAX_EXPORT_BATCH_SIZE": "64", "OTEL_BSP_MAX_QUEUE_SIZE": "256"}.items()]}}}
    result = [instrumentation]
    for name, namespace, port, spec in [("p3-native-api", NS, 8000, api), ("p3-native-mcp", "default", 8080, mcp)]:
        metadata = meta(name, namespace)
        result.append({"apiVersion": "v1", "kind": "Service", "metadata": metadata,
                       "spec": {"type": "ClusterIP", "selector": {"app": name, **LABELS},
                                "ports": [{"port": port, "targetPort": port}]}})
        metadata = copy.deepcopy(metadata)
        metadata["annotations"] = {"instrumentation.opentelemetry.io/inject-python": NS + "/p3-native-python"}
        if name == "p3-native-mcp":
            metadata["annotations"]["instrumentation.opentelemetry.io/otel-python-platform"] = "musl"
        result.append({"apiVersion": "v1", "kind": "Pod", "metadata": metadata, "spec": spec})
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mcp-source", help="approved namespace/deployment")
    parser.add_argument("--api-source", help="approved namespace/deployment")
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--apply", action="store_true")
    actions.add_argument("--cleanup", action="store_true")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("choose a new receipt path")
    existing = [(kind, namespace, name, get(kind, namespace, name)) for kind, namespace, name in TARGETS]
    for kind, namespace, name, old in existing:
        if old and any(old["metadata"].get("labels", {}).get(k) != v for k, v in LABELS.items()):
            raise RuntimeError("canary resource has another owner")
    result = {"schema": "agent-mcp-e2e-p3-native-canary/v1", "observed_at": datetime.now(timezone.utc).isoformat(),
              "resources": [{"kind": k, "namespace": ns, "name": n} for k, ns, n in TARGETS],
              "applied": args.apply, "cleanup": args.cleanup}
    if args.cleanup:
        # Pods first; no namespace/Secret/original workload deletion.
        for kind, namespace, name, old in sorted(existing, key=lambda item: item[0] != "Pod"):
            if old:
                kube("-n", namespace, "delete", kind, name, "--wait=false")
        for attempt in range(30):
            remaining = [n for k, ns, n in TARGETS if get(k, ns, n)]
            if not remaining:
                break
            time.sleep(1)
        result["remaining"] = remaining
        if remaining:
            raise RuntimeError("canary removal not yet verified")
    else:
        if not args.mcp_source or not args.api_source:
            parser.error("source Deployment references are required")
        if any(old for _, _, _, old in existing):
            raise RuntimeError("canary already exists; inspect or clean up before recreating")
        docs = documents(args.mcp_source, args.api_source)
        result["sources"] = {"mcp": args.mcp_source, "api": args.api_source}
        result["images"] = [c["image"] for d in docs if d["kind"] == "Pod" for c in d["spec"]["containers"]]
        result["sdk_image"] = SDK_IMAGE
        result["credential_handling"] = "existing default-namespace Secret references only; values never read"
        if args.apply:
            kube("apply", "--field-manager=agent-mcp-e2e-p3-native", "-f", "-", document=docs[0])
            # Confirm admission before starting either workload.
            for doc in docs:
                if doc["kind"] == "Pod":
                    for attempt in range(10):
                        preview = json.loads(kube("apply", "--dry-run=server", "-o", "json", "-f", "-", document=doc))
                        if SDK_IMAGE in [c["image"] for c in preview["spec"].get("initContainers", [])]:
                            break
                        time.sleep(0.5)
                    else:
                        raise RuntimeError("selected canary was not injected; not starting Pods")
            kube("apply", "--field-manager=agent-mcp-e2e-p3-native", "-f", "-", document={"apiVersion": "v1", "kind": "List", "items": docs[1:]})
    with args.output.open("x") as handle:
        json.dump(result, handle, indent=2)
        handle.write("\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
