import types
import unittest
from pii_language_fallback import install_language_fallback


class NoFeatures(Exception):
    pass


class LanguageFallbackTests(unittest.TestCase):
    def test_loaded_single_language_handles_no_features_without_altering_text(self):
        seen = []
        def detector(text):
            seen.append(text)
            raise NoFeatures()
        service = types.SimpleNamespace(SUPPORTED_LANGS=['ja'], detect_language=detector)
        self.assertEqual(install_language_fallback(service, NoFeatures), 'ja')
        for text in ('http-proof@example.test', '+81 90-1234-5678'):
            self.assertEqual(service.detect_language(text), 'ja')
        self.assertEqual(seen, ['http-proof@example.test', '+81 90-1234-5678'])

    def test_successful_detection_is_preserved(self):
        service = types.SimpleNamespace(SUPPORTED_LANGS=['en', 'ja'], detect_language=lambda text: 'ja')
        install_language_fallback(service, NoFeatures)
        self.assertEqual(service.detect_language('東京'), 'ja')

    def test_unrelated_errors_are_not_swallowed(self):
        def detector(text):
            raise RuntimeError('synthetic failure')
        service = types.SimpleNamespace(SUPPORTED_LANGS=['ja'], detect_language=detector)
        install_language_fallback(service, NoFeatures)
        with self.assertRaises(RuntimeError):
            service.detect_language('input')

    def test_fallback_is_loaded_deterministic_and_prefers_english_when_loaded(self):
        for languages, expected in ((['ja', 'en'], 'en'), (['zh', 'ja'], 'ja')):
            def detector(text):
                raise NoFeatures()
            service = types.SimpleNamespace(SUPPORTED_LANGS=languages, detect_language=detector)
            install_language_fallback(service, NoFeatures)
            self.assertEqual(service.detect_language('123'), expected)

    def test_missing_loaded_pipeline_prevents_wsgi_startup(self):
        service = types.SimpleNamespace(SUPPORTED_LANGS=[], detect_language=lambda text: 'en')
        with self.assertRaises(ValueError):
            install_language_fallback(service, NoFeatures)


if __name__ == '__main__':
    unittest.main()
