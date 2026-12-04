#!/usr/bin/env python3
"""Preview a dedicated AI Gateway and its public DP certificate. Never apply.

Private keys are not accepted. Generated manifests, plans and logs must stay
outside the repository. Existing gateway resources may not be updated/deleted.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import ssl
import subprocess

ROOT = Path(__file__).resolve().parent.parent
PROJECT = "agent-mcp-e2e-demo"
ALLOWED = {
    ("ai_gateway", "e2e-ai-gateway"),
    ("ai_gateway_data_plane_certificate", "e2e-dp-certificate"),
}


def public_certificate(text):
    if len(text) > 65536 or "PRIVATE KEY" in text:
        raise ValueError("supply only a public PEM certificate")
    if text.count("-----BEGIN CERTIFICATE-----") != 1:
        raise ValueError("supply one public PEM certificate")
    pem = text.strip() + "\n"
    der = ssl.PEM_cert_to_DER_cert(pem)
    return pem, hashlib.sha256(der).hexdigest()


def validate_plan(plan):
    changes = plan.get("changes")
    if not isinstance(changes, list) or len(changes) > 2:
        raise ValueError("unexpected plan size")
    seen = set()
    for change in changes:
        identity = (change.get("resource_type"), change.get("resource_ref"))
        if identity not in ALLOWED or identity in seen:
            raise ValueError("resource outside the dedicated gateway packet")
        if change.get("action") != "CREATE" or change.get("namespace") != PROJECT:
            raise ValueError("only project-scoped creates are permitted")
        seen.add(identity)
        if identity[0] == "ai_gateway":
            fields = change.get("fields", {})
            if fields.get("name") != PROJECT or fields.get("labels", {}).get("project") != PROJECT:
                raise ValueError("unexpected gateway identity")
    return len(changes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--certificate", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()
    output = args.output_dir.resolve()
    if output == ROOT or ROOT in output.parents:
        parser.error("generated runtime material must stay outside the repository")
    if output.exists():
        parser.error("choose a new private output directory")
    pem, fingerprint = public_certificate(args.certificate.read_text())
    output.mkdir(parents=True, mode=0o700)
    output.chmod(0o700)
    certificate = {
        "_defaults": {"kongctl": {"namespace": PROJECT}},
        "ai_gateway_data_plane_certificates": [{
            "ref": "e2e-dp-certificate",
            "ai_gateway": "REFERENCE_TO_DEDICATED_GATEWAY",
            "title": "Agent MCP E2E Kubernetes data plane",
            "description": "Public mTLS certificate for the dedicated demo data plane",
            "cert": pem,
        }],
    }
    text = json.dumps(certificate, indent=2).replace(
        '"REFERENCE_TO_DEDICATED_GATEWAY"', "!ref e2e-ai-gateway#id"
    )
    manifest = output / "certificate.yaml"
    manifest.write_text(text + "\n")
    manifest.chmod(0o600)
    plan_path = output / "plan.json"
    environment = dict(os.environ)
    token = (environment.get("KONNECT_PAT") or environment.get("KONNECT_TOKEN")
             or environment.get("KONGCTL_DEFAULT_KONNECT_PAT"))
    if token:
        environment["KONGCTL_DEFAULT_KONNECT_PAT"] = token
    command = [
        "rtk", "proxy", "kongctl", "plan", "--mode", "apply",
        "-f", str(ROOT / "config/konnect/e2e-ai-gateway.yaml"),
        "-f", str(manifest), "--require-namespace", PROJECT,
        "--output-file", str(plan_path), "--log-file", str(output / "kongctl.log"),
        "--no-telemetry",
    ]
    result = subprocess.run(command, cwd=ROOT, env=environment,
                            capture_output=True, text=True, timeout=120)
    if result.returncode:
        print(json.dumps({"pass": False, "stage": "plan", "exit_code": result.returncode,
                          "detail": "inspect the CLI error privately; no credentials printed"}))
        return result.returncode
    plan_path.chmod(0o600)
    plan = json.loads(plan_path.read_text())
    count = validate_plan(plan)
    receipt = {
        "pass": True, "namespace": PROJECT, "planned_creates": count,
        "certificate_der_sha256": fingerprint,
        "plan_sha256": hashlib.sha256(plan_path.read_bytes()).hexdigest(),
        "resource_mutations": 0, "provider_calls": 0,
    }
    (output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
