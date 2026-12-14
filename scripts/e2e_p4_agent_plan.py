#!/usr/bin/env python3
"""Preview only two dedicated A2A Agent registrations; no model/credential changes or apply."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
PROJECT = 'agent-mcp-e2e-demo'
ROLES = {'e2e-insurance-guide': 'insurance', 'e2e-weather-guide': 'weather'}


def validate_plan(plan, gateway_id):
    changes = plan.get('changes')
    if not isinstance(changes, list) or len(changes) > 2:
        raise ValueError('unexpected plan size')
    seen = set()
    for change in changes:
        ref = change.get('resource_ref')
        if change.get('resource_type') != 'ai_gateway_agent' or ref not in ROLES or ref in seen:
            raise ValueError('unexpected or duplicate resource')
        if change.get('action') != 'CREATE' or change.get('namespace') != PROJECT:
            raise ValueError('only project-scoped creates are allowed')
        if change.get('parent') != {'ref': 'e2e-ai-gateway', 'id': gateway_id}:
            raise ValueError('wrong parent Gateway')
        parent = change.get('protecting_parent', {})
        if parent.get('resource_id') != gateway_id or parent.get('resource_name') != PROJECT:
            raise ValueError('wrong protecting Gateway')
        fields = change.get('fields', {})
        role = ROLES[ref]
        config = fields.get('config', {})
        route = config.get('route', {})
        if fields.get('name') != ref or fields.get('type') != 'a2a' or fields.get('labels', {}).get('project') != PROJECT:
            raise ValueError('wrong Agent identity')
        if config.get('url') != f'http://{role}-guide.{PROJECT}.svc.cluster.local:8000':
            raise ValueError('unexpected upstream')
        if route.get('paths') != ['/e2e/agents/' + role] or route.get('protocols') != ['http']:
            raise ValueError('unexpected ingress')
        if route.get('response_buffering') is not False or config.get('logging', {}).get('payloads') is not False:
            raise ValueError('streaming/privacy contract changed')
        if fields.get('policies') or fields.get('access') or config.get('upstream') or config.get('proxy'):
            raise ValueError('auth/policy changes require another preview')
        seen.add(ref)
    return len(changes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, required=True)
    args = parser.parse_args()
    directory = args.output_dir.resolve()
    if directory == ROOT or ROOT in directory.parents or directory.exists():
        parser.error('choose a new private directory outside the repo')
    directory.mkdir(parents=True, mode=0o700)
    directory.chmod(0o700)
    env = dict(os.environ)
    token = env.get('KONNECT_PAT') or env.get('KONNECT_TOKEN') or env.get('KONGCTL_DEFAULT_KONNECT_PAT')
    if token:
        env['KONGCTL_DEFAULT_KONNECT_PAT'] = token
    prefix = ['rtk', 'proxy', 'kongctl', '--profile', 'default', '--log-file', str(directory / 'kongctl.log')]
    raw = subprocess.check_output(prefix + ['get', 'ai-gateway', PROJECT, '--region', 'us', '-o', 'json',
        '--jq', '{id,name,labels}'], env=env, text=True, stderr=subprocess.PIPE, timeout=30)
    gateway = json.loads(raw)
    if gateway.get('name') != PROJECT or gateway.get('labels', {}).get('KONGCTL-namespace') != PROJECT:
        raise RuntimeError('dedicated Gateway ownership mismatch')
    plan_path = directory / 'plan.json'
    result = subprocess.run(prefix + ['plan', '--mode', 'apply', '-f', str(ROOT / 'config/konnect/e2e-ai-gateway.yaml'),
        '-f', str(ROOT / 'config/konnect/e2e-guide-agents.yaml'), '--require-namespace', PROJECT,
        '--output-file', str(plan_path), '--no-telemetry'], env=env, text=True, capture_output=True, timeout=120)
    if result.returncode:
        raise RuntimeError('plan failed; inspect private CLI diagnostics')
    plan_path.chmod(0o600)
    plan = json.loads(plan_path.read_text())
    count = validate_plan(plan, gateway['id'])
    receipt = {'schema': 'agent-mcp-e2e-p4-agent-plan/v1', 'namespace': PROJECT,
        'creates': count, 'updates': 0, 'deletes': 0, 'provider_calls': 0,
        'plan_sha256': hashlib.sha256(plan_path.read_bytes()).hexdigest(),
        'resources': sorted(c['resource_ref'] for c in plan['changes'])}
    (directory / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
    print(json.dumps(receipt))


if __name__ == '__main__':
    main()
