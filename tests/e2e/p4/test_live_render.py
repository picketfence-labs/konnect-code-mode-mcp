import copy
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('live_render', ROOT / 'scripts/e2e_p4_live_render.py')
live = importlib.util.module_from_spec(spec); spec.loader.exec_module(live)


def fixtures():
    preimages = []
    for i, ((ns, name), (role, container)) in enumerate(live.TARGETS.items(), 1):
        body = {'replicas': 1, 'selector': {'matchLabels': {'app': name}}, 'strategy': {'type': 'Recreate'},
                'template': {'metadata': {'labels': {'app': name}}, 'spec': {'containers': [{
                    'name': container, 'image': 'synthetic-old:1', 'env': [{'name': 'PORT', 'value': '3000' if role == 'ui' else '8000'}],
                    'envFrom': [{'secretRef': {'name': 'old-preserved-for-rollback'}}],
                    'resources': {'limits': {'memory': '512Mi'}}}], 'securityContext': {}}}}
        preimages.append({'namespace': ns, 'name': name, 'uid': f'{i:08d}-1111-1111-1111-111111111111',
            'revision': '2', 'redacted_fields': [], 'replicas': 1, 'ready_replicas': 1,
            'selected_spec': body, 'spec_sha256': live.hash_json(body)})
    publication = {'status': 'PUBLIC_DISTRIBUTION_VERIFIED', 'source_revision': live.APP_REVISION, 'images': {}}
    for suffix, digest in [('guide', 'a'), ('ui', 'b')]:
        publication['images']['konnect-code-mode-mcp-' + suffix] = {'visibility': 'public', 'anonymous_manifest_config_get': 'PASS',
            'source_revision': live.APP_REVISION, 'platform': 'linux/arm64', 'config_digest': 'sha256:' + digest * 64,
            'approved_config_id': 'sha256:' + digest * 64, 'distribution_digest': 'sha256:' + ('c' if suffix == 'guide' else 'd') * 64}
    return preimages, publication


class LiveRenderTests(unittest.TestCase):
    def admitted(self, preview):
        objects = [{'apiVersion': 'apps/v1', 'kind': 'Deployment',
                 'metadata': {'name': c['name'], 'namespace': c['namespace'], 'uid': c['uid']},
                 'spec': copy.deepcopy(c['desired_spec'])} for c in preview['deployment_updates']]
        for obj in objects:
            env = obj['spec']['template']['spec']['containers'][0]['env']
            next(e for e in env if e['name'] == 'POD_UID')['valueFrom']['fieldRef']['apiVersion'] = 'v1'
        return objects

    def test_server_defaults_bind_exact_reverse_patch_without_authorizing_apply(self):
        before, images = fixtures(); preview = live.render(before, images, 'a' * 32)
        admitted = self.admitted(preview)
        result = live.bind_admission(preview, admitted)
        self.assertNotIn('admitted_spec', preview['deployment_updates'][0])
        self.assertTrue(result['deployment_rollback_ready'])
        self.assertFalse(result['apply_ready']); self.assertFalse(result['rollback_ready'])
        for c, obj in zip(result['deployment_updates'], admitted):
            self.assertEqual(c['rollback_json_patch'][1]['value'], obj['spec'])
            self.assertEqual(c['rollback_json_patch'][2]['value'], c['rollback_original_spec'])
            self.assertFalse(c['applied'])

    def test_wrong_uid_image_run_container_or_duplicate_admission_is_rejected(self):
        before, images = fixtures(); preview = live.render(before, images, 'a' * 32)
        for mutation in ['uid', 'image', 'run', 'container', 'duplicate']:
            objs = self.admitted(preview)
            self.assertTrue(live.bind_admission(preview, objs)['deployment_rollback_ready'])
            if mutation == 'uid': objs[0]['metadata']['uid'] = 'wrong'
            if mutation == 'image': objs[0]['spec']['template']['spec']['containers'][0]['image'] = 'changed'
            if mutation == 'run': objs[0]['spec']['template']['metadata']['annotations']['demo.validation-run-id'] = 'b' * 32
            if mutation == 'container': objs[0]['spec']['template']['spec']['containers'].append({'name': 'other'})
            if mutation == 'duplicate': objs[1] = copy.deepcopy(objs[0])
            with self.assertRaises(ValueError): live.bind_admission(preview, objs)

    def test_unrequested_readonly_mount_init_or_other_pod_fields_are_rejected(self):
        before, images = fixtures(); preview = live.render(before, images, 'a' * 32)
        for mutation in ['readonly', 'init', 'podfield']:
            objs = self.admitted(preview); pod = objs[0]['spec']['template']['spec']
            self.assertTrue(live.bind_admission(preview, objs)['deployment_rollback_ready'])
            if mutation == 'readonly': pod['containers'][0]['volumeMounts'][0]['readOnly'] = True
            if mutation == 'init': pod['initContainers'] = [{'name': 'injected', 'image': 'other'}]
            if mutation == 'podfield': pod['hostNetwork'] = True
            with self.assertRaises(ValueError): live.bind_admission(preview, objs)

    def test_exact_three_updates_are_disarmed_and_input_and_services_unchanged(self):
        before, images = fixtures(); original = copy.deepcopy(before)
        result = live.render(before, images, 'a' * 32)
        self.assertEqual(before, original)
        self.assertEqual(len(result['deployment_updates']), 3)
        self.assertEqual(result['service_changes'], 0)
        self.assertEqual(result['grants_created'], 0)
        self.assertFalse(result['apply_ready'])
        self.assertFalse(result['rollback_ready'])
        for old, change in zip(before, result['deployment_updates']):
            patch = change['forward_json_patch']
            self.assertEqual(patch[:2], [{'op': 'test', 'path': '/metadata/uid', 'value': old['uid']},
                {'op': 'test', 'path': '/spec', 'value': old['selected_spec']}])
            self.assertEqual(change['rollback_original_spec'], old['selected_spec'])
            self.assertEqual(change['desired_spec']['selector'], old['selected_spec']['selector'])
            self.assertIn('@sha256:', change['desired_spec']['template']['spec']['containers'][0]['image'])

    def test_private_state_tmpfs_nonroot_and_explicit_stage_binding(self):
        before, images = fixtures()
        for change in live.render(before, images, 'a' * 32)['deployment_updates']:
            pod = change['desired_spec']['template']['spec']; container = pod['containers'][0]
            self.assertEqual(pod['securityContext']['runAsUser'], 10001)
            self.assertEqual(pod['securityContext']['fsGroup'], 10001)
            self.assertFalse(pod['automountServiceAccountToken'])
            self.assertTrue(container['securityContext']['readOnlyRootFilesystem'])
            self.assertEqual(container['securityContext']['capabilities']['drop'], ['ALL'])
            env = {e['name']: e for e in container['env']}
            for key in ['E2E_VALIDATION_STAGE_LEDGER', 'E2E_VALIDATION_CONTROL']:
                self.assertEqual(env[key]['value'], '1')
            self.assertEqual(env['POD_UID']['valueFrom']['fieldRef']['fieldPath'], 'metadata.uid')
            self.assertEqual(env['E2E_VALIDATION_STATE_DIRECTORY']['value'], '/run/e2e-validation/process')
            self.assertEqual(env['E2E_VALIDATION_GRANT_FILE']['value'], live.STATE + '/active-grant.json')
            self.assertEqual(container['volumeMounts'][-2]['mountPath'], '/run/e2e-validation')
            self.assertEqual([v['emptyDir']['sizeLimit'] for v in pod['volumes']], ['16Mi', '64Mi'])
            self.assertFalse(any('hostPath' in v or 'secret' in v for v in pod['volumes']))

    def test_ui_is_last_and_old_secrets_only_in_rollback(self):
        before, images = fixtures(); result = live.render(before, images, 'a' * 32)
        ui = next(c for c in result['deployment_updates'] if c['role'] == 'ui')
        self.assertEqual(ui['desired_spec']['strategy'], {'type': 'Recreate'})
        container = ui['desired_spec']['template']['spec']['containers'][0]
        self.assertNotIn('envFrom', container)
        for change in result['deployment_updates']:
            container = change['desired_spec']['template']['spec']['containers'][0]
            self.assertNotIn('envFrom', container)
            contract = next(s for s in result['secret_contracts'] if s['name'] == 'e2e-runtime-' + change['role'])
            env = {e['name']: e for e in container['env']}
            for key in contract['required_keys']:
                self.assertEqual(env[key]['valueFrom']['secretKeyRef'], {'name': contract['name'], 'key': key, 'optional': False})
            for key in contract['conditional_keys']:
                self.assertTrue(env[key]['valueFrom']['secretKeyRef']['optional'])
                self.assertIn('before arm', contract['conditional_key_rule'])
        self.assertEqual(result['cutover_order'][-1], 'chat-ui last after Guide acceptance')
        self.assertTrue(all(s['values'] is None and s['rendered_secret_manifest'] is False for s in result['secret_contracts']))

    def test_receipt_source_platform_visibility_and_digest_are_required(self):
        for field, value in [('visibility', 'private'), ('platform', 'linux/amd64'), ('source_revision', '0' * 40),
                             ('distribution_digest', 'tag-only'), ('anonymous_manifest_config_get', 'UNCONFIRMED'),
                             ('approved_config_id', 'sha256:' + 'f' * 64)]:
            before, images = fixtures(); images['images']['konnect-code-mode-mcp-guide'][field] = value
            with self.assertRaises(ValueError): live.render(before, images, 'a' * 32)

    def test_both_config_digests_missing_empty_or_equally_invalid_are_rejected(self):
        for value in [None, '', 'not-a-digest']:
            before, images = fixtures(); entry = images['images']['konnect-code-mode-mcp-guide']
            if value is None:
                entry.pop('config_digest'); entry.pop('approved_config_id')
            else:
                entry['config_digest'] = entry['approved_config_id'] = value
            with self.assertRaises(ValueError): live.render(before, images, 'a' * 32)

    def test_unready_redacted_changed_hash_or_extra_target_is_rejected(self):
        for field, value in [('ready_replicas', 0), ('redacted_fields', ['secret']), ('spec_sha256', '0' * 64),
                             ('uid', '-' * 36), ('replicas', True), ('name', 'unrelated')]:
            before, images = fixtures(); before[0][field] = value
            with self.assertRaises(ValueError): live.render(before, images, 'a' * 32)
        before, images = fixtures(); before[1] = copy.deepcopy(before[0])
        with self.assertRaises(ValueError): live.render(before, images, 'a' * 32)

    def test_foreign_literals_commands_mounts_or_containers_cannot_be_copied(self):
        for kind in ['literal', 'command', 'mount', 'alias_mount', 'volume', 'container', 'replicas']:
            before, images = fixtures(); pod = before[0]['selected_spec']['template']['spec']; container = pod['containers'][0]
            if kind == 'literal': container['env'].append({'name': 'API_KEY', 'value': 'never-copy'})
            if kind == 'command': container['command'] = ['unverified']
            if kind == 'mount': container['volumeMounts'] = [{'name': 'old', 'mountPath': '/tmp'}]
            if kind == 'alias_mount': container['volumeMounts'] = [{'name': 'old-other-name', 'mountPath': '/var/run/e2e-validation'}]
            if kind == 'volume': pod['volumes'] = [{'name': 'validation-state', 'emptyDir': {}}]
            if kind == 'container': pod['containers'].append({'name': 'unexpected'})
            if kind == 'replicas': before[0]['selected_spec']['replicas'] = 0
            before[0]['spec_sha256'] = live.hash_json(before[0]['selected_spec'])
            with self.assertRaises(ValueError): live.render(before, images, 'a' * 32)

    def test_invalid_run_ids_and_publication_state_never_render(self):
        before, images = fixtures()
        for run in ['0' * 32, 'a' * 31, '../not-a-run', None]:
            with self.assertRaises(ValueError): live.render(before, images, run)
        images['status'] = 'UPLOADED_BUT_PRIVATE'
        with self.assertRaises(ValueError): live.render(before, images, 'a' * 32)

    def test_pii_uses_fixed_offline_model_and_mounted_demo_fallback_without_fixture_relay(self):
        bundle = live.pii_resources('a' * 32, 'synthetic-wsgi', 'synthetic-fallback')
        self.assertEqual([o['kind'] for o in bundle['items']], ['ConfigMap', 'Deployment', 'Service'])
        config, deployment, service = bundle['items']
        self.assertEqual(config['data']['nlp_engine_conf.yml'], live.NLP)
        self.assertIn('labels_to_ignore:\n  - PERSON', live.NLP)
        pod = deployment['spec']['template']['spec']; container = pod['containers'][0]
        self.assertEqual(container['image'], live.PII_IMAGE)
        self.assertEqual(container['command'], ['poetry', 'run', 'gunicorn'])
        self.assertEqual(container['args'][-1], 'pii_demo_wsgi:app')
        self.assertEqual(pod['securityContext']['runAsUser'], 10001)
        self.assertTrue(container['securityContext']['readOnlyRootFilesystem'])
        self.assertEqual(container['resources']['limits']['memory'], '2Gi')
        self.assertEqual(service['spec']['ports'][0]['port'], 8080)
        self.assertNotIn('e2e-s0-fixture', json.dumps(bundle))
        for value in ['', 'x' * 4096]:
            with self.assertRaises(ValueError): live.pii_resources('a' * 32, value, 'fallback')


if __name__ == '__main__': unittest.main()
