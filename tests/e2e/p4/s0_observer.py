"""Bounded, synthetic-only leak checks. Missing observation is never a pass.

This module inspects supplied bytes; it does not collect logs, contact a sink,
or prove that the caller supplied every byte from a live Gateway.
"""
import hashlib
import json
import re

MAX_BYTES = 262144
METADATA_KEYS = frozenset({"original_text", "analyzer_results"})
JSON_STRING = re.compile(r'"(?:[^"\\]|\\.)*"')


def inspect_payload(raw, sentinels=(), credentials=(), *, complete=True):
    """Return fixed booleans/counts/digest, never original bytes or error text."""
    if not isinstance(raw, bytes):
        raise TypeError("observation_bytes_required")
    if isinstance(sentinels, str) or isinstance(credentials, str):
        raise ValueError("synthetic_marker_sequences_required")
    sentinels, credentials = tuple(sentinels), tuple(credentials)
    patterns = sentinels + credentials
    if any(not isinstance(value, str) or not value for value in patterns):
        raise ValueError("nonempty_synthetic_markers_required")
    result = {"status": "UNCONFIRMED", "scanned_bytes": 0,
              "sha256": hashlib.sha256(raw).hexdigest(), "complete": False,
              "sentinel_present": False, "credential_present": False,
              "metadata_present": False}
    if not raw or len(raw) > MAX_BYTES:
        return result
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return result
    # JSON strings may themselves contain serialized tool JSON or escaped log fields.
    pending, visited = [(text, 0)], set()
    exhaustive = True
    while pending:
        current, depth = pending.pop()
        if depth > 32 or len(visited) >= 10000:
            exhaustive = False
            break
        if current in visited:
            continue
        visited.add(current)
        result["sentinel_present"] |= any(value in current for value in sentinels)
        result["credential_present"] |= any(value in current for value in credentials)
        result["metadata_present"] |= bool(re.search(
            r'"(?:original_text|analyzer_results)"\s*:', current, re.IGNORECASE))
        try:
            parsed = json.loads(current)
        except RecursionError:
            exhaustive = False
            parsed = None
        except ValueError:
            parsed = None
        nodes = [parsed]
        while nodes:
            node = nodes.pop()
            if isinstance(node, dict):
                result["metadata_present"] |= any(key.lower() in METADATA_KEYS for key in node)
                nodes.extend(node.keys())
                nodes.extend(node.values())
            elif isinstance(node, list):
                nodes.extend(node)
            elif isinstance(node, str) and node not in visited:
                pending.append((node, depth + 1))
        # Also decode JSON fields in prefixed/newline-delimited log fragments.
        for match in JSON_STRING.finditer(current):
            try:
                value = json.loads(match.group())
            except ValueError:
                exhaustive = False
                continue
            if value not in visited:
                pending.append((value, depth + 1))
    result["scanned_bytes"] = len(raw)
    result["complete"] = bool(complete and exhaustive)
    if any(result[key] for key in ("sentinel_present", "credential_present", "metadata_present")):
        result["status"] = "FAIL"
    elif result["complete"]:
        result["status"] = "PASS"
    return result


def summarize_coverage(required_planes, evidence):
    """Summarize explicit planes only. This is not an automatic live collector."""
    required = tuple(required_planes)
    if not required or len(set(required)) != len(required):
        raise ValueError("distinct_observation_planes_required")
    missing = [name for name in required if name not in evidence
               or evidence[name].get("status") not in ("PASS", "FAIL")
               or not evidence[name].get("complete")
               or evidence[name].get("scanned_bytes", 0) <= 0]
    failed = [name for name in required if evidence.get(name, {}).get("status") == "FAIL"]
    return {"status": "FAIL" if failed else "UNCONFIRMED" if missing else "PASS",
            "required_planes": list(required), "missing_planes": missing, "failed_planes": failed}
