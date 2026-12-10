"""Demo-only language fallback; the installed PII engine still sanitizes text."""


def install_language_fallback(service, no_features_error):
    languages = tuple(sorted(set(service.SUPPORTED_LANGS or ())))
    if not languages or any(not isinstance(item, str) or not item for item in languages):
        raise ValueError('pii_demo_loaded_languages_required')
    detector = service.detect_language
    fallback = 'en' if 'en' in languages else languages[0]

    def detect_language(text):
        try:
            return detector(text)
        except no_features_error:
            return fallback

    service.detect_language = detect_language
    return fallback
