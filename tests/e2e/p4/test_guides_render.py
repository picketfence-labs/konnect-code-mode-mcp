import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('guides_render', ROOT / 'scripts/e2e_p4_guides_render.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ImageBoundary(unittest.TestCase):
    def test_rejects_mutable_registry_tag(self):
        with self.assertRaises(ValueError):
            module.render('ghcr.io/picketfence-labs/konnect-code-mode-mcp-guide:latest')

    def test_rejects_a_local_tag_with_another_content_id(self):
        with self.assertRaises(ValueError):
            module.render('agent-mcp-e2e-guide:p4-canary-aaaaaaaaaaaa', 'sha256:' + 'b' * 64)

    def test_cache_canary_never_pulls_or_inherits_service_credentials(self):
        value = module.render('agent-mcp-e2e-guide:p4-canary-aaaaaaaaaaaa', 'sha256:' + 'a' * 64)
        pods = [x['spec']['template']['spec'] for x in value['items'] if x['kind'] == 'Deployment']
        self.assertEqual(len(pods), 2)
        for pod in pods:
            self.assertFalse(pod['automountServiceAccountToken'])
            self.assertFalse(pod['enableServiceLinks'])
            self.assertEqual(pod['containers'][0]['imagePullPolicy'], 'Never')
            self.assertIn({'name': 'AGENT_MODE', 'value': 'canary'}, pod['containers'][0]['env'])
            self.assertTrue(all('valueFrom' not in e for e in pod['containers'][0]['env']))


if __name__ == '__main__':
    unittest.main()
