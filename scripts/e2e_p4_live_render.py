#!/usr/bin/env python3
"""Render a review-only live runtime bundle from fixed images and exact GET preimages."""
import argparse
import copy
import hashlib
import json
from pathlib import Path
import re

APP_REVISION = '843ebf4cfec4f520d15c58750c2c21e6000204f9'
NS = 'agent-mcp-e2e-demo'
TARGETS = {(NS, 'insurance-guide'): ('insurance', 'guide'), (NS, 'weather-guide'): ('weather', 'guide'), ('demo', 'chat-ui'): ('ui', 'chat-ui')}
SAFE_LITERAL_NAMES = {'GUIDE_ROLE', 'AGENT_MODE', 'PORT', 'HOSTNAME', 'NODE_ENV', 'AGENT_PUBLIC_BASE_URL',
    'LLM_PROVIDER', 'CHAT_EXECUTION_MODE', 'OPENAI_COMPATIBLE_BASE_URL', 'OPENAI_COMPATIBLE_MODEL', 'OPENAI_COMPATIBLE_INCLUDE_USAGE',
    'GUIDE_LLM_BASE_URL', 'GUIDE_LLM_MODEL', 'GUIDE_MCP_URL', 'MCP_WEATHER_URL', 'MCP_INSURANCE_URL', 'GEMINI_MODEL', 'A2A_GATEWAY_BASE_URL',
    'E2E_OTEL_ENABLED', 'E2E_OTLP_TRACES_URL', 'OTEL_SDK_DISABLED', 'OTEL_SERVICE_NAME', 'POD_UID',
    'E2E_VALIDATION_STAGE_LEDGER', 'E2E_VALIDATION_CONTROL', 'E2E_VALIDATION_RUN_ID', 'E2E_VALIDATION_STATE_DIRECTORY', 'E2E_VALIDATION_GRANT_FILE'}
ENDPOINT = 'http://e2e-ai-gateway.' + NS + '.svc.cluster.local:8000'
# The pinned Debian images resolve /var/run to /run. The private publisher
# requires a canonical parent, so the mount and every runtime binding use /run.
STATE_PARENT = '/run/e2e-validation'
STATE = STATE_PARENT + '/process'
PII_IMAGE = 'kong/ai-pii-service:v0.3.1-ja@sha256:09dcc6aecd13d6e9c2314d1a9316307141c8dd109c4c0ed38328ced3c3920fe5'
NLP = 'nlp_engine_name: spacy\nmodels:\n- lang_code: ja\n  model_name: ja_core_news_lg\nner_model_configuration:\n  labels_to_ignore:\n  - PERSON\n'
hash_json = lambda x: hashlib.sha256(json.dumps(x, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def require(value, reason):
    if not value:
        raise ValueError(reason)


def image_bindings(receipt):
    require(receipt.get('status') == 'PUBLIC_DISTRIBUTION_VERIFIED' and receipt.get('source_revision') == APP_REVISION,
            'verified_public_image_receipt_required')
    result = {}
    for role, suffix in [('guide', 'guide'), ('ui', 'ui')]:
        name = 'konnect-code-mode-mcp-' + suffix
        entry = receipt.get('images', {}).get(name, {})
        require(entry.get('visibility') == 'public' and entry.get('anonymous_manifest_config_get') == 'PASS'
                and entry.get('source_revision') == APP_REVISION and entry.get('platform') == 'linux/arm64'
                and re.fullmatch(r'sha256:[a-f0-9]{64}', entry.get('config_digest') or '')
                and re.fullmatch(r'sha256:[a-f0-9]{64}', entry.get('approved_config_id') or '')
                and entry.get('config_digest') == entry.get('approved_config_id')
                and re.fullmatch(r'sha256:[a-f0-9]{64}', entry.get('distribution_digest', '')),
                'invalid_distribution_binding')
        result[role] = 'ghcr.io/picketfence-labs/' + name + '@' + entry['distribution_digest']
    return result


def render(preimages, publication, run_id):
    require(isinstance(run_id, str) and re.fullmatch('[a-f0-9]{32}', run_id) and run_id != '0' * 32, 'invalid_preview_run')
    images = image_bindings(publication)
    require(isinstance(preimages, list) and len(preimages) == 3, 'three_exact_preimages_required')
    seen, changes, secret_contracts = set(), [], []
    for before in preimages:
        target = (before.get('namespace'), before.get('name'))
        require(target in TARGETS and target not in seen, 'unexpected_or_duplicate_target')
        seen.add(target)
        role, container_name = TARGETS[target]
        require(before.get('redacted_fields') == [] and type(before.get('replicas')) is int and type(before.get('ready_replicas')) is int
                and before['replicas'] == before['ready_replicas'] == 1
                and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', before.get('uid', '')) and str(before.get('revision', '')).isdigit(),
                'unsafe_or_unready_preimage')
        original = before['selected_spec']
        require(hash_json(original) == before.get('spec_sha256'), 'preimage_spec_hash_mismatch')
        require(type(original.get('replicas')) is int and original['replicas'] == 1, 'preimage_replica_mismatch')
        require(original.get('selector', {}).get('matchLabels', {}).get('app') == target[1], 'selector_binding_mismatch')
        desired = copy.deepcopy(original)
        spec = desired['template']['spec']
        require(len(spec.get('containers', [])) == 1 and not spec.get('initContainers')
                and spec['containers'][0].get('name') == container_name, 'unexpected_runtime_containers')
        require(not any(v.get('name') in ['validation-state', 'validation-tmp'] for v in spec.get('volumes', [])),
                'validation_volume_already_present')
        container = spec['containers'][0]
        require(not container.get('command') and not container.get('args')
                and all('value' not in e or e.get('name') in SAFE_LITERAL_NAMES for e in container.get('env', [])),
                'unverified_preimage_literal_or_command')
        desired['strategy'] = {'type': 'Recreate'}
        metadata = desired['template'].setdefault('metadata', {})
        metadata.setdefault('annotations', {}).pop('demo.local-image-config-id', None)
        metadata['annotations']['demo.validation-run-id'] = run_id
        metadata.setdefault('labels', {})['demo-phase'] = 'p4-live-preview'
        spec['automountServiceAccountToken'] = False
        spec['enableServiceLinks'] = False
        spec.setdefault('nodeSelector', {})['kubernetes.io/arch'] = 'arm64'
        spec['securityContext'] = {**spec.get('securityContext', {}), 'runAsNonRoot': True, 'runAsUser': 10001,
                                   'runAsGroup': 10001, 'fsGroup': 10001, 'fsGroupChangePolicy': 'OnRootMismatch',
                                   'seccompProfile': {'type': 'RuntimeDefault'}}
        container['image'] = images['ui' if role == 'ui' else 'guide']
        container['imagePullPolicy'] = 'IfNotPresent'
        container['securityContext'] = {**container.get('securityContext', {}), 'allowPrivilegeEscalation': False,
                                        'readOnlyRootFilesystem': True, 'capabilities': {'drop': ['ALL']}}
        secret_name = 'e2e-runtime-' + role
        container.pop('envFrom', None)
        env = {entry['name']: copy.deepcopy(entry) for entry in container.get('env', [])}
        values = {'E2E_VALIDATION_STAGE_LEDGER': '1', 'E2E_VALIDATION_CONTROL': '1',
                  'E2E_VALIDATION_RUN_ID': run_id, 'E2E_VALIDATION_STATE_DIRECTORY': STATE,
                  'E2E_VALIDATION_GRANT_FILE': STATE + '/active-grant.json',
                  'E2E_OTEL_ENABLED': 'true', 'E2E_OTLP_TRACES_URL': 'http://e2e-alloy.' + NS + '.svc.cluster.local:4318/v1/traces'}
        if role == 'ui':
            values.update(LLM_PROVIDER='openai-compatible', CHAT_EXECUTION_MODE='a2a', OPENAI_COMPATIBLE_BASE_URL=ENDPOINT + '/e2e/llm/v1',
                          OPENAI_COMPATIBLE_MODEL='e2e-chat', OPENAI_COMPATIBLE_INCLUDE_USAGE='true', A2A_GATEWAY_BASE_URL=ENDPOINT)
            secret_keys = ['OPENAI_COMPATIBLE_HEADERS_JSON', 'A2A_HEADERS_JSON']
        else:
            values.update(AGENT_MODE='live', GUIDE_ROLE=role, GUIDE_LLM_BASE_URL=ENDPOINT + '/e2e/llm/v1', GUIDE_LLM_MODEL='e2e-chat',
                          GUIDE_MCP_URL='http://dataplane-ingress-dataplane-9zrnp.default.svc.cluster.local/mcp/agent-mcp-e2e-p1-mixed')
            secret_keys = ['GUIDE_LLM_HEADERS_JSON']
        env.update({name: {'name': name, 'value': value} for name, value in values.items()})
        env['POD_UID'] = {'name': 'POD_UID', 'valueFrom': {'fieldRef': {'fieldPath': 'metadata.uid'}}}
        for key in secret_keys:
            env[key] = {'name': key, 'valueFrom': {'secretKeyRef': {'name': secret_name, 'key': key, 'optional': False}}}
        if role != 'ui':
            key = 'GUIDE_MCP_HEADERS_JSON'
            env[key] = {'name': key, 'valueFrom': {'secretKeyRef': {'name': secret_name, 'key': key, 'optional': True}}}
        container['env'] = list(env.values())
        mounts = container.setdefault('volumeMounts', [])
        require(not any(m.get('mountPath') in [STATE_PARENT, '/var/run/e2e-validation', '/tmp'] for m in mounts), 'runtime_mount_conflict')
        mounts.extend([{'name': 'validation-state', 'mountPath': STATE_PARENT},
                       {'name': 'validation-tmp', 'mountPath': '/tmp'}])
        spec.setdefault('volumes', []).extend([{'name': 'validation-state', 'emptyDir': {'medium': 'Memory', 'sizeLimit': '16Mi'}},
                                              {'name': 'validation-tmp', 'emptyDir': {'medium': 'Memory', 'sizeLimit': '64Mi'}}])
        forward = [{'op': 'test', 'path': '/metadata/uid', 'value': before['uid']},
                   {'op': 'test', 'path': '/spec', 'value': original}, {'op': 'replace', 'path': '/spec', 'value': desired}]
        changes.append({'namespace': target[0], 'name': target[1], 'role': role, 'uid': before['uid'],
                        'previous_revision': before['revision'], 'preimage_spec_sha256': before['spec_sha256'],
                        'forward_json_patch': forward, 'desired_spec': desired,
                        'rollback_original_spec': original,
                        'rollback_condition': 'Bind the exact post-admission spec/UID/run to a guarded reverse JSON patch before apply',
                        'admission': 'NOT_RUN', 'applied': False})
        secret_contracts.append({'namespace': target[0], 'name': secret_name, 'required_keys': secret_keys,
                                 'conditional_keys': [] if role == 'ui' else ['GUIDE_MCP_HEADERS_JSON'],
                                 'conditional_key_rule': None if role == 'ui' else 'Required when the MCP Source requires caller authentication; otherwise may be absent. Verify Source auth before arm.',
                                 'values': None, 'rendered_secret_manifest': False})
    return {'schema': 'e2e.live-runtime-preview/v1', 'image_source_revision': APP_REVISION, 'proposed_run_id': run_id,
            'deployment_updates': changes, 'secret_contracts': secret_contracts, 'service_changes': 0,
            'grants_created': 0, 'model_requests': 0, 'apply_ready': False,
            'cutover_order': ['PII/CP readiness separately', 'insurance-guide', 'weather-guide', 'chat-ui last after Guide acceptance'],
            'rollback_ready': False,
            'remaining': ['PII/CP and secret supply preview', 'server normalization/guarded rollback', 'independent review', 'explicit apply/stage authorization']}


def bind_admission(preview, admissions):
    """Bind reverse patches to the exact server-dry-run specs; never apply them."""
    require(isinstance(admissions, list) and len(admissions) == 3, 'three_admissions_required')
    result = copy.deepcopy(preview)
    by_target = {(c['namespace'], c['name']): c for c in result['deployment_updates']}
    seen = set()

    for obj in admissions:
        metadata = obj.get('metadata', {})
        target = (metadata.get('namespace'), metadata.get('name'))
        require(obj.get('apiVersion') == 'apps/v1' and obj.get('kind') == 'Deployment'
                and target in by_target and target not in seen, 'unexpected_admission_target')
        seen.add(target)
        change = by_target[target]
        require(metadata.get('uid') == change['uid'], 'admission_uid_mismatch')
        admitted = obj.get('spec')
        expected = copy.deepcopy(change['desired_spec'])
        # The one observed default for these exact GET preimages. Unknown
        # admission mutations (including added mounts/containers) require review.
        for container in expected['template']['spec']['containers']:
            for entry in container['env']:
                if entry['name'] == 'POD_UID':
                    entry['valueFrom']['fieldRef'].setdefault('apiVersion', 'v1')
        require(json.dumps(admitted, sort_keys=True) == json.dumps(expected, sort_keys=True),
                'admission_changed_requested_spec')
        change.update(admission='SERVER_DRY_RUN_PASS', admitted_spec=admitted,
                      admitted_spec_sha256=hash_json(admitted),
                      rollback_json_patch=[{'op': 'test', 'path': '/metadata/uid', 'value': change['uid']},
                          {'op': 'test', 'path': '/spec', 'value': admitted},
                          {'op': 'replace', 'path': '/spec', 'value': change['rollback_original_spec']}],
                      rollback_condition='Actual post-apply UID/spec must equal this admitted UID/spec; otherwise stop and re-preview')
    result['deployment_rollback_ready'] = True
    result['rollback_ready'] = False  # CP/PII/Secret rollback remains a separate requirement.
    result['remaining'] = ['PII/CP and secret supply preview', 'independent review', 'explicit apply/stage authorization']
    return result


def pii_resources(run_id, wsgi_source, fallback_source):
    require(re.fullmatch('[a-f0-9]{32}', run_id or '') and run_id != '0' * 32, 'invalid_preview_run')
    require(isinstance(wsgi_source, str) and isinstance(fallback_source, str) and 0 < len(wsgi_source) < 4096
            and 0 < len(fallback_source) < 4096, 'invalid_demo_pii_source')
    labels = {'app': 'e2e-pii-service', 'app.kubernetes.io/part-of': NS, 'demo-phase': 'p4-live-preview', 'e2e-run': run_id}
    metadata = lambda name: {'name': name, 'namespace': NS, 'labels': dict(labels)}
    config = {'apiVersion': 'v1', 'kind': 'ConfigMap', 'metadata': metadata('e2e-pii-nlp'), 'data': {
        'nlp_engine_conf.yml': NLP, 'pii_demo_wsgi.py': wsgi_source, 'pii_language_fallback.py': fallback_source}}
    probe = {'httpGet': {'path': '/llm/v1/status', 'port': 'pii-http'}, 'periodSeconds': 2, 'timeoutSeconds': 2}
    env = {'HOME': '/tmp', 'TMPDIR': '/tmp', 'PYTHONDONTWRITEBYTECODE': '1', 'FLASK_ENV': 'production',
        'PII_SERVICE_ENGINE_CONF': '/etc/e2e-pii/nlp_engine_conf.yml', 'PII_SERVICE_LOG_LEVEL': 'critical', 'LOG_LEVEL': 'critical',
        'POETRY_VIRTUALENVS_CREATE': 'false', 'PYTHONPATH': '/app/ai_pii_service:/etc/e2e-pii',
        'OMP_NUM_THREADS': '1', 'OPENBLAS_NUM_THREADS': '1', 'MKL_NUM_THREADS': '1'}
    deployment = {'apiVersion': 'apps/v1', 'kind': 'Deployment', 'metadata': metadata('e2e-pii-service'), 'spec': {
        'replicas': 1, 'strategy': {'type': 'Recreate'}, 'selector': {'matchLabels': {'app': 'e2e-pii-service'}},
        'template': {'metadata': {'labels': dict(labels)}, 'spec': {'automountServiceAccountToken': False, 'enableServiceLinks': False,
            'nodeSelector': {'kubernetes.io/arch': 'arm64'}, 'securityContext': {'runAsNonRoot': True, 'runAsUser': 10001,
                'runAsGroup': 10001, 'seccompProfile': {'type': 'RuntimeDefault'}},
            'containers': [{'name': 'pii', 'image': PII_IMAGE, 'imagePullPolicy': 'IfNotPresent',
                'command': ['poetry', 'run', 'gunicorn'], 'args': ['-w', '1', '-b', '0.0.0.0:8080', '--log-level', 'critical',
                    '--access-logfile', '-', 'pii_demo_wsgi:app'],
                'ports': [{'name': 'pii-http', 'containerPort': 8080}],
                'env': [{'name': k, 'value': v} for k, v in env.items()],
                'securityContext': {'allowPrivilegeEscalation': False, 'readOnlyRootFilesystem': True, 'capabilities': {'drop': ['ALL']}},
                'resources': {'requests': {'cpu': '250m', 'memory': '1Gi'}, 'limits': {'cpu': '1', 'memory': '2Gi'}},
                'startupProbe': {**probe, 'failureThreshold': 45}, 'readinessProbe': probe,
                'volumeMounts': [{'name': 'tmp', 'mountPath': '/tmp'}, {'name': 'nlp', 'mountPath': '/etc/e2e-pii', 'readOnly': True}]}],
            'volumes': [{'name': 'tmp', 'emptyDir': {'medium': 'Memory', 'sizeLimit': '32Mi'}},
                        {'name': 'nlp', 'configMap': {'name': 'e2e-pii-nlp', 'defaultMode': 0o444}}]}}}}
    service = {'apiVersion': 'v1', 'kind': 'Service', 'metadata': metadata('e2e-pii-service'), 'spec': {
        'type': 'ClusterIP', 'selector': {'app': 'e2e-pii-service'}, 'ports': [{'name': 'pii-http', 'port': 8080, 'targetPort': 'pii-http'}]}}
    return {'apiVersion': 'v1', 'kind': 'List', 'items': [config, deployment, service]}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--preimages', type=Path, required=True)
    p.add_argument('--images', type=Path, required=True)
    p.add_argument('--run-id', required=True)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--admissions', type=Path, help='JSON array of three exact server-dry-run Deployment objects')
    a = p.parse_args()
    result = render(json.loads(a.preimages.read_text()), json.loads(a.images.read_text()), a.run_id)
    root = Path(__file__).resolve().parents[1]
    result['pii_create_candidates'] = pii_resources(a.run_id, (root / 'tests/e2e/p4/pii_demo_wsgi.py').read_text(),
                                                   (root / 'tests/e2e/p4/pii_language_fallback.py').read_text())
    if a.admissions:
        result = bind_admission(result, json.loads(a.admissions.read_text()))
    with a.output.open('x') as f:
        json.dump(result, f, indent=2); f.write('\n')
    print(json.dumps({'status': 'PREVIEW_ONLY', 'deployment_updates': 3, 'services_changed': 0,
                      'secret_values': 0, 'grants_created': 0, 'apply_ready': False}))


if __name__ == '__main__':
    main()
