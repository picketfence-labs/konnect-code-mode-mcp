#!/usr/bin/env python3
"""Render two canary Guide Deployments/Services from a verified ghcr digest; never apply."""
import argparse
import json
from pathlib import Path
import re

NS = 'agent-mcp-e2e-demo'
IMAGE = re.compile(r'ghcr\.io/picketfence-labs/konnect-code-mode-mcp-guide@sha256:[a-f0-9]{64}')


def render(image, local_image_id=None):
    if local_image_id is None:
        if not IMAGE.fullmatch(image):
            raise ValueError('supply the verified project ghcr digest, not a tag or image config ID')
    elif (not re.fullmatch(r'sha256:[a-f0-9]{64}', local_image_id)
          or image != 'agent-mcp-e2e-guide:p4-canary-' + local_image_id[7:19]):
        raise ValueError('local protocol canary requires its exact content ID and derived tag')
    items = []
    for role in ['insurance', 'weather']:
        name = role + '-guide'
        labels = {'app': name, 'app.kubernetes.io/part-of': NS, 'demo-phase': 'p4-canary'}
        metadata = {'name': name, 'namespace': NS, 'labels': labels}
        probe = {'httpGet': {'path': '/health', 'port': 8000}, 'periodSeconds': 5, 'timeoutSeconds': 2}
        items.append({'apiVersion': 'apps/v1', 'kind': 'Deployment', 'metadata': metadata,
            'spec': {'replicas': 1, 'strategy': {'type': 'Recreate'}, 'selector': {'matchLabels': {'app': name}},
                'template': {'metadata': {'labels': labels, 'annotations':
                    {'demo.local-image-config-id': local_image_id} if local_image_id else {}}, 'spec': {
                    'automountServiceAccountToken': False, 'enableServiceLinks': False,
                    'securityContext': {'runAsNonRoot': True, 'runAsUser': 10001, 'runAsGroup': 10001,
                                        'seccompProfile': {'type': 'RuntimeDefault'}},
                    'containers': [{'name': 'guide', 'image': image, 'imagePullPolicy': 'Never' if local_image_id else 'IfNotPresent',
                        'ports': [{'name': 'a2a', 'containerPort': 8000}],
                        'env': [{'name': 'GUIDE_ROLE', 'value': role}, {'name': 'AGENT_MODE', 'value': 'canary'},
                                {'name': 'PORT', 'value': '8000'}, {'name': 'AGENT_PUBLIC_BASE_URL',
                                 'value': 'http://e2e-ai-gateway.' + NS + '.svc.cluster.local:8000/e2e/agents/' + role}],
                        'readinessProbe': probe, 'startupProbe': {**probe, 'failureThreshold': 24},
                        'resources': {'requests': {'cpu': '50m', 'memory': '64Mi'},
                                      'limits': {'cpu': '500m', 'memory': '256Mi'}},
                        'securityContext': {'allowPrivilegeEscalation': False, 'readOnlyRootFilesystem': True,
                                            'capabilities': {'drop': ['ALL']}}}]}}}})
        items.append({'apiVersion': 'v1', 'kind': 'Service', 'metadata': metadata,
                      'spec': {'type': 'ClusterIP', 'selector': {'app': name},
                               'ports': [{'name': 'a2a', 'port': 8000, 'targetPort': 'a2a'}]}})
    return {'apiVersion': 'v1', 'kind': 'List', 'items': items}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', required=True)
    parser.add_argument('--local-image-id', help='protocol canary only; verify loaded/live image ID separately')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    data = render(args.image, args.local_image_id)
    with args.output.open('x') as handle:
        json.dump(data, handle, indent=2)
        handle.write('\n')
    print(json.dumps({'output': str(args.output), 'namespace': NS, 'resources': len(data['items']), 'mode': 'canary', 'provider_calls': 0}))


if __name__ == '__main__':
    main()
