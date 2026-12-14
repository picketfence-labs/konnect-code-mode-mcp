import copy
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('agent_plan', ROOT / 'scripts/e2e_p4_agent_plan.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class AgentPlanBoundary(unittest.TestCase):
    def setUp(self):
        self.gateway = '00000000-0000-0000-0000-000000000001'
        self.plan = {'changes': [{'resource_ref': 'e2e-insurance-guide', 'resource_type': 'ai_gateway_agent',
            'action': 'CREATE', 'namespace': module.PROJECT,
            'parent': {'ref': 'e2e-ai-gateway', 'id': self.gateway},
            'protecting_parent': {'resource_id': self.gateway, 'resource_name': module.PROJECT},
            'fields': {'name': 'e2e-insurance-guide', 'type': 'a2a', 'labels': {'project': module.PROJECT},
                'config': {'url': f'http://insurance-guide.{module.PROJECT}.svc.cluster.local:8000',
                    'route': {'paths': ['/e2e/agents/insurance'], 'protocols': ['http'], 'response_buffering': False},
                    'logging': {'payloads': False}}}}]}

    def test_accepts_owned_create_or_zero_drift(self):
        self.assertEqual(module.validate_plan(self.plan, self.gateway), 1)
        self.assertEqual(module.validate_plan({'changes': []}, self.gateway), 0)

    def test_rejects_shared_parent_and_updates(self):
        for field, value in [('action', 'UPDATE'), ('namespace', 'shared')]:
            plan = copy.deepcopy(self.plan)
            plan['changes'][0][field] = value
            with self.assertRaises(ValueError):
                module.validate_plan(plan, self.gateway)
        plan = copy.deepcopy(self.plan)
        plan['changes'][0]['parent']['id'] = 'another-gateway'
        with self.assertRaises(ValueError):
            module.validate_plan(plan, self.gateway)

    def test_rejects_new_auth_or_raw_payload_logging(self):
        for mutate in ['auth', 'payload', 'proxy']:
            plan = copy.deepcopy(self.plan)
            config = plan['changes'][0]['fields']['config']
            if mutate == 'auth':
                config['upstream'] = {'auth': {'type': 'aws'}}
            elif mutate == 'proxy':
                config['proxy'] = {'https_proxy': {'host': 'proxy.example.invalid'}}
            else:
                config['logging']['payloads'] = True
            with self.assertRaises(ValueError):
                module.validate_plan(plan, self.gateway)

    def test_rejects_duplicate_and_model_resource(self):
        duplicate = copy.deepcopy(self.plan)
        duplicate['changes'] *= 2
        with self.assertRaises(ValueError):
            module.validate_plan(duplicate, self.gateway)
        other = copy.deepcopy(self.plan)
        other['changes'][0]['resource_type'] = 'ai_gateway_model'
        with self.assertRaises(ValueError):
            module.validate_plan(other, self.gateway)


if __name__ == '__main__':
    unittest.main()
