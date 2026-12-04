"""The preview packet must not broaden scope or accept private key material."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("gateway_plan", ROOT / "scripts/e2e_p2_gateway_plan.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
render_spec = importlib.util.spec_from_file_location("gateway_render", ROOT / "scripts/e2e_p2_gateway_render.py")
renderer = importlib.util.module_from_spec(render_spec)
render_spec.loader.exec_module(renderer)


class PlanScopeTests(unittest.TestCase):
    def change(self, **overrides):
        result = {"resource_type": "ai_gateway", "resource_ref": "e2e-ai-gateway",
                  "action": "CREATE", "namespace": module.PROJECT,
                  "fields": {"name": module.PROJECT, "labels": {"project": module.PROJECT}}}
        result.update(overrides)
        return result

    def test_dedicated_create_is_accepted(self):
        self.assertEqual(module.validate_plan({"changes": [self.change()]}), 1)

    def test_updates_and_deletes_are_rejected(self):
        for action in ["UPDATE", "DELETE"]:
            with self.subTest(action=action), self.assertRaises(ValueError):
                module.validate_plan({"changes": [self.change(action=action)]})

    def test_another_namespace_is_rejected(self):
        with self.assertRaises(ValueError):
            module.validate_plan({"changes": [self.change(namespace="local-ai-gateway")]})

    def test_another_gateway_identity_is_rejected(self):
        with self.assertRaises(ValueError):
            module.validate_plan({"changes": [self.change(fields={"name": "shared"})]})

    def test_extra_or_duplicate_resources_are_rejected(self):
        for changes in [[self.change(resource_ref="another")], [self.change(), self.change()]]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                module.validate_plan({"changes": changes})

    def test_private_keys_and_multiple_certificates_are_rejected(self):
        for value in ["-----BEGIN PRIVATE KEY-----\nnot-a-key", "-----BEGIN CERTIFICATE-----" * 2]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                module.public_certificate(value)


class EndpointScopeTests(unittest.TestCase):
    def gateway(self):
        return {"name": renderer.PROJECT, "labels": {"KONGCTL-namespace": renderer.PROJECT},
                "deployment_type": "hybrid", "konnect_managed": False,
                "endpoints": {"configuration": "https://example.us.cp.konghq.com",
                              "telemetry": "https://example.us.tp.konghq.com"}}

    def test_dedicated_endpoints_render(self):
        text = renderer.render(self.gateway(), "__CONFIGURATION_HOST__ __TELEMETRY_HOST__")
        self.assertEqual(text, "example.us.cp.konghq.com example.us.tp.konghq.com")

    def test_shared_gateway_is_rejected(self):
        gateway = self.gateway()
        gateway["name"] = "local-ai-gateway"
        with self.assertRaises(ValueError):
            renderer.render(gateway, "__CONFIGURATION_HOST__")

    def test_another_owner_is_rejected(self):
        gateway = self.gateway()
        gateway["labels"] = {"KONGCTL-namespace": "another-project"}
        with self.assertRaises(ValueError):
            renderer.render(gateway, "__CONFIGURATION_HOST__")

    def test_untrusted_endpoint_forms_are_rejected(self):
        for value in ["http://example.us.cp.konghq.com", "https://example.us.cp.konghq.com.evil.test",
                      "https://user:password@example.us.cp.konghq.com", "https://example.us.cp.konghq.com?token=x",
                      "https://example.us.cp.konghq.com/path", "https://example.us.cp.konghq.com:8443"]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                renderer.endpoint_host(value, ".cp.konghq.com")


if __name__ == "__main__":
    unittest.main()
