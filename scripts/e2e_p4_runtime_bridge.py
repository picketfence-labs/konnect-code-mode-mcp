#!/usr/bin/env python3
"""Explicit operator bridge; default preview, no network, no raw Pod/log receipts."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import selectors
import time
from types import SimpleNamespace


def require(condition):
    if not condition:
        raise ValueError('runtime_bridge_refused')


def private_json(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
                and stat.S_IMODE(info.st_mode) == 0o600 and 0 < info.st_size <= 16384)
        return json.loads(os.read(fd, 16385))
    finally:
        os.close(fd)


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()


def validate_request(request, directory):
    require(isinstance(request, dict) and request.get('schema') == 'e2e.runtime-control/v1')
    operation = request.get('operation')
    expected_keys = {'handoff': {'nonce'}, 'deliver': {'nonce', 'state_sha256', 'grant'}, 'revoke': set()}
    require(operation in expected_keys and set(request) == {'schema', 'operation', 'expected'} | expected_keys[operation])
    d = request['expected']
    require(isinstance(d, dict) and set(d) == {'schema', 'role', 'run_id', 'pod_uid', 'instance_id', 'max_requests', 'max_usd'})
    require(d['schema'] == 'e2e.validation-grant/v2' and d['role'] in ('ui', 'insurance', 'weather', 'probe'))
    require(bool(re.fullmatch('[a-f0-9]{32}', d['run_id'])) and bool(re.fullmatch('[a-f0-9-]{36}', d['instance_id'])))
    require(directory.startswith('/') and str(Path(directory)) == directory and '..' not in Path(directory).parts)
    if operation != 'revoke':
        require(bool(re.fullmatch('[a-f0-9]{32}', request['nonce'])))
    return d


def target_snapshot(pod, args, descriptor):
    require(isinstance(pod, dict))
    meta, spec, status = pod['metadata'], pod['spec'], pod['status']
    require(meta['uid'] == args.pod_uid == descriptor['pod_uid'] and meta.get('deletionTimestamp') is None
            and meta['name'] == args.pod and meta['namespace'] == args.namespace and status['phase'] == 'Running')
    containers = [c for c in spec['containers'] if c.get('name') == args.container]
    states = [c for c in status['containerStatuses'] if c.get('name') == args.container]
    require(len(containers) == 1 and len(states) == 1)
    c, s = containers[0], states[0]
    require(s['ready'] is True and 'running' in s['state'] and s['imageID'] == args.image_id
            and s['containerID'] == args.container_id and bool(re.search(r'(?:@|^)sha256:[a-f0-9]{64}$', s['imageID'])))
    require(bool(re.search(r'@sha256:[a-f0-9]{64}$', c['image'])))
    container_uid = c.get('securityContext', {}).get('runAsUser')
    uid = container_uid if container_uid is not None else spec.get('securityContext', {}).get('runAsUser')
    require(uid == 10001)
    env = {e['name']: e.get('value') for e in c.get('env', []) if e.get('name')}
    require(env.get('E2E_VALIDATION_STAGE_LEDGER') == '1' and env.get('E2E_VALIDATION_CONTROL') == '1'
            and env.get('E2E_VALIDATION_RUN_ID') == descriptor['run_id']
            and env.get('E2E_VALIDATION_STATE_DIRECTORY') == args.directory
            and env.get('E2E_VALIDATION_GRANT_FILE') == args.directory + '/active-grant.json')
    require(env.get('POD_UID') == descriptor['pod_uid'] or any(e.get('name') == 'POD_UID'
            and e.get('valueFrom', {}).get('fieldRef', {}).get('fieldPath') == 'metadata.uid' for e in c.get('env', [])))
    if descriptor['role'] in ('insurance', 'weather'):
        require(env.get('GUIDE_ROLE') == descriptor['role'])
    return {k: s[k] for k in ('containerID', 'imageID', 'restartCount')}


def validate_response(result, request):
    operation = request['operation']
    require(result.get('schema') == 'e2e.runtime-control-result/v1' and result.get('status') == 'PASS'
            and result.get('operation') == operation)
    if operation == 'handoff':
        require(set(result) == {'schema', 'status', 'operation', 'handoff', 'previous_grant_sha256'})
        h = result['handoff']
        require(set(h) == {'schema', 'nonce', 'state', 'state_sha256'}
                and h['schema'] == 'e2e.validation-runtime-handoff/v1' and h['nonce'] == request['nonce'])
        state = h['state']
        require(set(state) == {'schema', 'sequence', 'idle', 'descriptor', 'checkpoint'}
                and state['schema'] == 'e2e.validation-runtime-state/v1' and state['idle'] is True
                and type(state['sequence']) is int and state['sequence'] > 0 and state['descriptor'] == request['expected'])
        c = state['checkpoint']
        require(set(c) == {'attempts', 'spent_usd', 'reserved_usd', 'stopped', 'stage'}
                and c['stopped'] is False and c['reserved_usd'] == 0)
        # The pinned in-container Node client validates the digest using JSON.stringify.
        # Python re-encoding of numeric state is not the JS canonical byte representation.
        require(bool(re.fullmatch('[a-f0-9]{64}', h['state_sha256'])))
        return h  # Compatible with the existing --handoff-nonce host ledger CLI.
    if operation == 'deliver':
        require(set(result) == {'schema', 'status', 'operation', 'grant_sha256'})
        require(bool(re.fullmatch('[a-f0-9]{64}', result['grant_sha256'])))
    else:
        require(set(result) == {'schema', 'status', 'operation', 'stopped', 'grant_absent'}
                and result['stopped'] is True and result['grant_absent'] is True)
    return result


def bounded_run(argv, *, input=None, timeout=10, **unused):
    """Bound captured stdout while reading; never capture arbitrary stderr."""
    proc = subprocess.Popen(argv, stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    selector = selectors.DefaultSelector()
    try:
        offset = 0
        if input:
            os.set_blocking(proc.stdin.fileno(), False)
            selector.register(proc.stdin, selectors.EVENT_WRITE, 'input')
        elif input is not None:
            proc.stdin.close()
        selector.register(proc.stdout, selectors.EVENT_READ, 'output')
        end = time.monotonic() + timeout
        output = bytearray()
        while selector.get_map():
            left = end - time.monotonic()
            if left <= 0:
                raise subprocess.TimeoutExpired('runtime_bridge', timeout)
            for key, _ in selector.select(min(left, .1)):
                if key.data == 'input':
                    offset += os.write(key.fileobj.fileno(), input[offset:])
                    if offset == len(input):
                        selector.unregister(key.fileobj); key.fileobj.close()
                    continue
                chunk = os.read(key.fileobj.fileno(), 4096)
                if not chunk:
                    selector.unregister(key.fileobj)
                else:
                    output.extend(chunk); require(len(output) <= 16384)
        return SimpleNamespace(returncode=proc.wait(timeout=max(.01, end-time.monotonic())), stdout=bytes(output))
    finally:
        selector.close()
        if proc.poll() is None:
            proc.kill(); proc.wait()
        proc.stdout.close()
        if proc.stdin is not None and not proc.stdin.closed:
            proc.stdin.close()


def pod_projection(container):
    require(bool(re.fullmatch('[a-z0-9][a-z0-9-]{0,62}', container)))
    q = lambda path: '{{if ' + path + '}}{{printf "%q" ' + path + '}}{{else}}""{{end}}'
    uid = lambda path: '{{if ne ' + path + ' nil}}' + '{{' + path + '}}' + '{{else}}null{{end}}'
    allowed = ['POD_UID', 'GUIDE_ROLE', 'E2E_VALIDATION_STAGE_LEDGER', 'E2E_VALIDATION_CONTROL',
               'E2E_VALIDATION_RUN_ID', 'E2E_VALIDATION_STATE_DIRECTORY', 'E2E_VALIDATION_GRANT_FILE']
    predicate = 'or ' + ' '.join('(eq .name "' + key + '")' for key in allowed)
    # Only target identity/config fields, no annotations, other containers or unrelated env.
    return ('{"metadata":{"uid":' + q('.metadata.uid') + ',"name":' + q('.metadata.name')
        + ',"namespace":' + q('.metadata.namespace') + ',"deletionTimestamp":{{if .metadata.deletionTimestamp}}"present"{{else}}null{{end}}},'
        + '"spec":{"securityContext":{"runAsUser":' + uid('.spec.securityContext.runAsUser') + '},"containers":['
        + '{{range .spec.containers}}{{if eq .name "' + container + '"}}{"name":' + q('.name') + ',"image":' + q('.image')
        + ',"securityContext":{"runAsUser":' + uid('.securityContext.runAsUser') + '},"env":['
        + '{{range .env}}{{if ' + predicate + '}}{"name":' + q('.name') + ',"value":' + q('.value')
        + ',"valueFrom":{"fieldRef":{"fieldPath":' + q('.valueFrom.fieldRef.fieldPath') + '}}},{{end}}{{end}}{}]},{{end}}{{end}}{}]},'
        + '"status":{"phase":' + q('.status.phase') + ',"containerStatuses":['
        + '{{range .status.containerStatuses}}{{if eq .name "' + container + '"}}{"name":' + q('.name')
        + ',"ready":{{.ready}},"state":{{if .state.running.startedAt}}{"running":{}}{{else}}{}{{end}},"imageID":'
        + q('.imageID') + ',"containerID":' + q('.containerID') + ',"restartCount":{{.restartCount}}},{{end}}{{end}}{}]}}')


def execute(args, request, run=bounded_run):
    descriptor = validate_request(request, args.directory)
    base = ['kubectl', '--context', args.context, '--namespace', args.namespace]

    def invoke(argv, data=None):
        r = run(argv, input=data, capture_output=True, timeout=10, check=False)
        require(r.returncode == 0 and len(r.stdout) <= 16384)
        return json.loads(r.stdout)

    get = base + ['get', 'pod', args.pod, '-o', 'go-template=' + pod_projection(args.container)]
    before = target_snapshot(invoke(get), args, descriptor)
    result = invoke(base + ['exec', '-i', args.pod, '-c', args.container, '--', 'node',
                           '/app/shared/validation-runtime-client.mjs', args.directory], compact(request))
    after = target_snapshot(invoke(get), args, descriptor)
    require(before == after)
    return validate_response(result, request)


def persist_result(fd, parent, request, result):
    # A file alone is diagnostic, even if it happens to survive a failed fsync.
    # Issuance additionally requires the exit-0 PASS stdout receipt and its exact byte hash.
    envelope = {'schema': 'e2e.runtime-bridge-output/v1', 'operation': request['operation'],
                'expected': request['expected'], 'result': result,
                'identity_scope': 'pod_container_stable_and_operation_instance_only'}
    data = compact(envelope) + b'\n'
    with os.fdopen(fd, 'wb') as stream:
        stream.write(data); stream.flush(); os.fsync(stream.fileno())
    dfd = os.open(parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(dfd)
    finally:
        os.close(dfd)
    return {'schema': 'e2e.runtime-bridge-receipt/v1', 'status': 'PASS', 'operation': request['operation'],
            'result_sha256': hashlib.sha256(data).hexdigest()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('context', 'namespace', 'pod', 'container', 'pod-uid', 'image-id', 'container-id', 'directory', 'request-file', 'output-file'):
        parser.add_argument('--' + option, required=True)
    parser.add_argument('--execute', action='store_true')
    args = parser.parse_args()
    fd = None
    try:
        request = private_json(args.request_file)
        validate_request(request, args.directory)
        if not args.execute:
            print(json.dumps({'status': 'PREVIEW_ONLY', 'operation': request['operation'], 'pod_exec': 0, 'files_written': 0}))
            return
        # Reserve a private output before mutating the target; never overwrite an earlier receipt.
        parent = Path(args.output_file).parent
        require(parent.resolve() == parent and stat.S_IMODE(parent.stat().st_mode) == 0o700
                and parent.stat().st_uid == os.getuid())
        fd = os.open(args.output_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        result = execute(args, request)
        owned_fd, fd = fd, None
        receipt = persist_result(owned_fd, parent, request, result)
        print(json.dumps(receipt))
    except Exception:
        # A timeout or identity change may follow a completed operation. Never retry/refund.
        print(json.dumps({'status': 'UNCONFIRMED', 'reason': 'runtime_bridge_unconfirmed', 'automatic_retry': False,
                          'allocation_refunded': False}))
        raise SystemExit(1)
    finally:
        if fd is not None:
            os.close(fd)


if __name__ == '__main__':
    main()
