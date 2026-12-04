#!/usr/bin/env python3
"""Render six dedicated P3 resources; no cluster mutation or credential access."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAMESPACE = "agent-mcp-e2e-demo"
PROJECT = "agent-mcp-e2e-demo"


def render():
    versions = json.loads((ROOT / "config/observability/versions.json").read_text())
    resources = []
    for component, config_file, ports, arguments in [
        ("alloy", "e2e.alloy", [("otlp-http", 4318), ("otlp-grpc", 4317), ("health", 12345)],
         ["run", "/etc/e2e/e2e.alloy", "--server.http.listen-addr=0.0.0.0:12345", "--storage.path=/var/lib/e2e"]),
        ("tempo", "e2e-tempo.yaml", [("otlp-http", 4318), ("query", 3200)],
         ["-target=all", "-config.file=/etc/e2e/e2e-tempo.yaml"]),
    ]:
        name = "e2e-" + component
        labels = {"app": name, "app.kubernetes.io/part-of": PROJECT, "demo-phase": "p3"}
        metadata = {"name": name, "namespace": NAMESPACE, "labels": labels}
        content = (ROOT / "config/observability" / config_file).read_text()
        image = versions[component]["image"]
        if "@sha256:" not in image:
            raise ValueError("use a verified digest")
        resources.append({"apiVersion": "v1", "kind": "ConfigMap", "metadata": metadata,
                          "data": {config_file: content}})
        port_items = [{"name": port_name, "containerPort": port} for port_name, port in ports]
        health_port = 12345 if component == "alloy" else 3200
        probe = {"httpGet": {"path": "/-/ready" if component == "alloy" else "/ready", "port": health_port},
                 "periodSeconds": 5, "timeoutSeconds": 2}
        container = {
            "name": component, "image": image, "imagePullPolicy": "IfNotPresent", "args": arguments,
            "ports": port_items, "readinessProbe": probe,
            "startupProbe": {**probe, "failureThreshold": 36},
            "resources": {"requests": {"cpu": "50m", "memory": "128Mi"},
                          "limits": {"cpu": "500m", "memory": "512Mi"}},
            "securityContext": {"allowPrivilegeEscalation": False, "readOnlyRootFilesystem": True,
                                "capabilities": {"drop": ["ALL"]}},
            "volumeMounts": [{"name": "config", "mountPath": "/etc/e2e", "readOnly": True},
                             {"name": "data", "mountPath": "/var/lib/e2e" if component == "alloy" else "/var/tempo"},
                             {"name": "tmp", "mountPath": "/tmp"}],
        }
        resources.append({"apiVersion": "apps/v1", "kind": "Deployment", "metadata": metadata,
            "spec": {"replicas": 1, "strategy": {"type": "Recreate"},
                     "selector": {"matchLabels": {"app": name}}, "template": {
                         "metadata": {"labels": labels, "annotations": {"demo.config-sha256": hashlib.sha256(content.encode()).hexdigest()}},
                         "spec": {"automountServiceAccountToken": False,
                                  "securityContext": {"runAsNonRoot": True, "runAsUser": 10001,
                                                      "runAsGroup": 10001, "fsGroup": 10001,
                                                      "seccompProfile": {"type": "RuntimeDefault"}},
                                  "containers": [container], "volumes": [
                                      {"name": "config", "configMap": {"name": name}},
                                      {"name": "data", "emptyDir": {"sizeLimit": "1Gi"}},
                                      {"name": "tmp", "emptyDir": {"sizeLimit": "64Mi"}},
                                  ]}}}})
        resources.append({"apiVersion": "v1", "kind": "Service", "metadata": metadata,
                          "spec": {"type": "ClusterIP", "selector": {"app": name},
                                   "ports": [{"name": n, "port": p, "targetPort": n} for n, p in ports]}})
    return {"apiVersion": "v1", "kind": "List", "items": resources}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    manifest = render()
    with args.output.open("x") as handle:
        json.dump(manifest, handle, indent=2)
        handle.write("\n")
    print(json.dumps({"output": str(args.output), "namespace": NAMESPACE,
                      "resources": [x["kind"] + "/" + x["metadata"]["name"] for x in manifest["items"]]}))


if __name__ == "__main__":
    main()
