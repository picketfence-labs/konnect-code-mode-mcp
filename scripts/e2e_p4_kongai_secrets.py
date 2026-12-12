#!/usr/bin/env python3
"""Plan/populate only two project-owned KongAI Store keys using deferred secrets.

Requires conversation authorization before --apply. Values never enter argv,
plans, receipts, or error output. No provider request or rotation is supported.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess

PROJECT = 'agent-mcp-e2e-demo'
SOURCES = {'e2e-kongai-gemini-key': ('gemini-api-key', 'E2E_KONGAI_GEMINI_API_KEY'),
           'e2e-kongai-opus-key': ('opus-api-key', 'E2E_KONGAI_OPUS_API_KEY')}  # gitleaks:allow -- public env-variable name only


def validate_plan(plan, gateway_id, store_id):
    changes = plan.get('changes')
    if not isinstance(changes, list) or len(changes) > 2:
        raise ValueError('unexpected_plan_size')
    seen = set()
    for change in changes:
        ref = change.get('resource_ref')
        if ref not in SOURCES or ref in seen:
            raise ValueError('unexpected_or_duplicate_secret')
        key, variable = SOURCES[ref]
        if change.get('resource_type') != 'ai_gateway_config_store_secret' or change.get('action') != 'CREATE':
            raise ValueError('only_new_secret_creation_allowed')
        if change.get('namespace') != PROJECT or change.get('parent', {}).get('id') != store_id:
            raise ValueError('wrong_store_or_namespace')
        if change.get('protecting_parent', {}).get('resource_id') != gateway_id:
            raise ValueError('wrong_gateway')
        if change.get('fields') != {'key': key}:
            raise ValueError('plaintext_or_unexpected_fields')
        if change.get('secret_writes') != [{'field': '/value', 'expression': {
            'parts': [{'source': {'kind': 'env', 'reference': variable}}]}}]:
            raise ValueError('unexpected_secret_source')
        seen.add(ref)
    return seen


def private_key_file(path):
    # Only explicitly supplied files. Never scan or alter a credential store.
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o777 not in {0o600, 0o400}:
            raise ValueError('private_owner_only_key_file_required')
        with os.fdopen(fd, 'rb', closefd=False) as handle:
            raw = handle.read(16385)
    finally:
        os.close(fd)
    return key_value(raw.decode('utf-8').rstrip('\r\n'))


def key_value(value):
    if (not isinstance(value, str) or not value or len(value) > 16384
            or value.startswith(('{', '[', '"')) or any(ord(c) < 33 or ord(c) > 126 for c in value)):
        raise ValueError('invalid_key_input')
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--kongctl', required=True)
    parser.add_argument('--gateway-id', required=True)
    parser.add_argument('--store-id', required=True)
    parser.add_argument('--output-dir', required=True, type=Path)
    parser.add_argument('--repo-root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--gemini-key-file', type=Path)
    parser.add_argument('--opus-key-file', type=Path)
    args = parser.parse_args()
    directory = args.output_dir.resolve()
    repo = args.repo_root.resolve()
    if directory.exists() or directory == repo or repo in directory.parents:
        parser.error('choose_new_private_output_outside_repo')
    directory.mkdir(parents=True, mode=0o700)
    directory.chmod(0o700)
    env = dict(os.environ)
    token = env.get('KONNECT_PAT') or env.get('KONNECT_TOKEN') or env.get('KONGCTL_DEFAULT_KONNECT_PAT')
    if token:
        env['KONGCTL_DEFAULT_KONNECT_PAT'] = token
    base = [args.kongctl, '--profile', 'default', '--log-file', os.devnull, '--no-telemetry']

    def cli(arguments, phase, current_env=env):
        if arguments[0] in {'get', 'plan', 'apply'}:
            arguments = [*arguments, '--base-url', 'https://us.api.konghq.com']
        result = subprocess.run(base + arguments, env=current_env, capture_output=True, text=True, timeout=90)
        if result.returncode:
            # SDK/API errors can echo sensitive request fields. Keep codes only.
            (directory / 'failure.json').write_text(json.dumps({'phase': phase, 'return_code': result.returncode}))
            raise ValueError('kongctl_failed_' + phase)
        return result.stdout

    if cli(['version'], 'version').strip() != '1.30.0':
        raise ValueError('pinned_kongctl_1_30_0_required')
    gateway = json.loads(cli(['get', 'ai-gateway', args.gateway_id, '--region', 'us', '-o', 'json',
        '--jq', '{id,name,labels}'], 'gateway'))
    if gateway.get('name') != PROJECT or gateway.get('id') != args.gateway_id or gateway.get('labels', {}).get('KONGCTL-namespace') != PROJECT:
        raise ValueError('gateway_ownership_mismatch')
    store = json.loads(cli(['get', 'ai-gateway', 'config-stores', 'e2e-kongai', '--gateway-id', args.gateway_id,
        '--region', 'us', '-o', 'json', '--jq', '{id,name}'], 'store'))
    if store != {'id': args.store_id, 'name': 'e2e-kongai'}:
        raise ValueError('store_binding_mismatch')
    planning_env = dict(env)
    for _, variable in SOURCES.values():
        planning_env.pop(variable, None)
    inputs = []
    for name in ['e2e-ai-gateway.yaml', 'e2e-kongai-store.yaml', 'e2e-kongai-secrets.yaml']:
        inputs.extend(['-f', str(repo / 'config/konnect' / name)])
    plan_path = directory / 'plan.json'
    cli(['plan', '--mode', 'apply', *inputs, '--require-namespace', PROJECT, '--region', 'us',
         '--output-file', str(plan_path)], 'plan', planning_env)
    plan_path.chmod(0o600)
    plan = json.loads(plan_path.read_text())
    refs = validate_plan(plan, args.gateway_id, args.store_id)
    receipt = {'schema': 'agent-mcp-e2e-kongai-secrets/v1', 'namespace': PROJECT, 'creates': len(refs),
        'updates': 0, 'deletes': 0, 'applied': False, 'provider_calls': 0,
        'plan_sha256': hashlib.sha256(plan_path.read_bytes()).hexdigest(), 'secret_values_stored_locally': False}
    path = directory / 'receipt.json'

    def save_receipt():
        path.write_text(json.dumps(receipt, indent=2) + '\n')
        path.chmod(0o600)

    if args.apply and refs:
        execution_env = dict(env)
        for ref in refs:
            _, variable = SOURCES[ref]
            source_file = args.gemini_key_file if ref == 'e2e-kongai-gemini-key' else args.opus_key_file
            execution_env[variable] = private_key_file(source_file) if source_file else key_value(env.get(variable))
        execution_path = directory / 'execution-transient.json'
        receipt['state'] = 'execution_started'
        save_receipt()
        try:
            output = cli(['apply', '--plan', str(plan_path), '--auto-approve', '--max-concurrency', '1',
                '--http-retry-max-attempts', '1', '--execution-report-file', str(execution_path),
                '--region', 'us', '-o', 'json'], 'apply', execution_env)
            summary = json.loads(output)['summary']
            if summary.get('failed') != 0 or summary.get('applied') != len(refs):
                raise ValueError('partial_execution_stop_without_retry')
            receipt['applied'] = True
            receipt['applied_count'] = summary['applied']
        finally:
            # Retain only the safe summary, never raw secret-operation output.
            if execution_path.exists():
                try:
                    metadata = json.loads(execution_path.read_text()).get('summary', {})
                    receipt['execution_counts'] = {key: metadata.get(key) if type(metadata.get(key)) is int else None
                        for key in ['applied', 'failed', 'skipped', 'total_changes']}
                except (ValueError, OSError):
                    receipt['execution_summary_unavailable'] = True
                execution_path.unlink()
            save_receipt()
        post_path = directory / 'post-plan.json'
        cli(['plan', '--mode', 'apply', *inputs, '--require-namespace', PROJECT, '--region', 'us',
             '--output-file', str(post_path)], 'post_plan', planning_env)
        post_path.chmod(0o600)
        receipt['post_plan_changes'] = len(json.loads(post_path.read_text())['changes'])
        if receipt['post_plan_changes']:
            save_receipt()
            raise ValueError('remaining_drift_no_automatic_retry')
        receipt['state'] = 'verified'
    elif args.apply:
        receipt['state'] = 'no_changes'
        receipt['post_plan_changes'] = 0
    save_receipt()
    print(json.dumps(receipt))
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (ValueError, OSError, subprocess.SubprocessError, UnicodeError):
        raise SystemExit('secret_bootstrap_stopped; inspect metadata-only receipt/failure code')
