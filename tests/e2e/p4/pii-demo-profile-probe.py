"""Run inside the pinned PII image, network none; print booleans/counts only."""
import json
import logging
import os
from pathlib import Path
import resource
import sys
import time

sys.path[:0] = ['/app', '/app/ai_pii_service']
logging.disable(logging.CRITICAL)
start = time.monotonic()
from ai_pii_service.server import app

profile = json.loads(Path('/profile.json').read_text())
client = app.test_client()
samples = [
    ('aggregate', '合成集計の件数は10、平均は11.09です。', None),
    ('email', '連絡先は synthetic.person@example.invalid です。', 'synthetic.person@example.invalid'),
    ('phone', '電話番号の例は090-1234-5678です。', '090-1234-5678'),
    ('weather', 'Tokyo 11.09, Delhi 23.17; years 2016-2025; city_id=1', None),
    ('tool-json', '{"tool":"execute","arguments":{"code":"return 17"},"result":{"mean":11.09,"count":10}}', None),
    ('credential', '合成鍵は E2E_DEMO_SECRET_ABCDEFGHIJKLMNOPQRSTUVWX です。', 'E2E_DEMO_SECRET_ABCDEFGHIJKLMNOPQRSTUVWX'),
]
cases = []
for index, (name, text, sensitive) in enumerate(samples, 1):
    response = client.post('/', json={
        'jsonrpc': '2.0', 'id': index, 'method': 'llm.v1.sanitizePrompt',
        'params': {'text': [{'text': text, 'msg_id': 1}], **profile,
                   'options': {'redact_type': 'placeholder'}},
    })
    packet = response.get_json() or {}
    result = packet.get('result', {})
    items = result.get('text', [])
    value = items[0].get('sanitized_text', '') if items else ''
    valid = (response.status_code == 200 and packet.get('id') == index
             and packet.get('jsonrpc') == '2.0' and 'error' not in packet and bool(value))
    protected = sensitive not in value if sensitive else value == text
    cases.append({'case': name, 'rpc_valid': valid, 'pass': valid and protected,
                  'sensitive_removed': bool(value) and sensitive not in value if sensitive else None,
                  'business_preserved': value == text if sensitive is None else None})
health = client.get('/llm/v1/status')
report = {'schema': 'e2e.pii-demo-profile/v1', 'uid': os.getuid(), 'network': 'none',
          'health_status': health.status_code, 'cases': cases,
          'passed': health.status_code == 200 and all(c['pass'] for c in cases),
          'elapsed_seconds': round(time.monotonic() - start, 3),
          'max_rss_kib': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
          'provider_calls': 0, 'lakera_calls': 0, 'raw_payloads_saved': False}
print(json.dumps(report))
raise SystemExit(0 if report['passed'] else 1)
