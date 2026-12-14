"""Gunicorn entry for the pinned PII service with a documented demo repair."""
from langdetect.lang_detect_exception import LangDetectException
from ai_pii_service import server
from pii_language_fallback import install_language_fallback

install_language_fallback(server, LangDetectException)
app = server.app
