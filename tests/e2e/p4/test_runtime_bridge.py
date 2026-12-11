import copy
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import json
import subprocess
import unittest
from unittest.mock import patch
import os
import tempfile
import sys
import shutil

ROOT=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location('bridge',ROOT/'scripts/e2e_p4_runtime_bridge.py')
bridge=importlib.util.module_from_spec(spec);spec.loader.exec_module(bridge)

class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.args=SimpleNamespace(context='synthetic',namespace='demo',pod='synthetic-pod',container='guide',
            pod_uid='synthetic-uid',image_id='sha256:'+'b'*64,container_id='containerd://synthetic',directory='/tmp/runtime')
        self.descriptor={'schema':'e2e.validation-grant/v2','role':'insurance','run_id':'a'*32,'pod_uid':'synthetic-uid',
            'instance_id':'11111111-1111-1111-1111-111111111111','max_requests':36,'max_usd':10*36/96}
        self.request={'schema':'e2e.runtime-control/v1','operation':'revoke','expected':self.descriptor}
        self.pod={'metadata':{'uid':'synthetic-uid','name':'synthetic-pod','namespace':'demo'},'spec':{'containers':[{
            'name':'guide','image':'registry/synthetic@sha256:'+'b'*64,'securityContext':{'runAsUser':10001},
            'env':[{'name':k,'value':v} for k,v in {'E2E_VALIDATION_STAGE_LEDGER':'1','E2E_VALIDATION_CONTROL':'1',
                'E2E_VALIDATION_RUN_ID':'a'*32,'E2E_VALIDATION_STATE_DIRECTORY':'/tmp/runtime',
                'E2E_VALIDATION_GRANT_FILE':'/tmp/runtime/active-grant.json','POD_UID':'synthetic-uid','GUIDE_ROLE':'insurance'}.items()]}]},
            'status':{'phase':'Running','containerStatuses':[{'name':'guide','ready':True,'state':{'running':{}},
                'imageID':self.args.image_id,'containerID':self.args.container_id,'restartCount':0}]}}
        self.result={'schema':'e2e.runtime-control-result/v1','status':'PASS','operation':'revoke','stopped':True,'grant_absent':True}
    def runner(self,results):
        calls=[]
        def run(argv,**kw):
            calls.append((argv,kw));value=results.pop(0)
            if isinstance(value,Exception):raise value
            return SimpleNamespace(returncode=0,stdout=json.dumps(value).encode(),stderr=b'')
        return run,calls
    def test_positive_target_and_private_stdin(self):
        run,calls=self.runner([self.pod,self.result,self.pod])
        self.assertEqual(bridge.execute(self.args,self.request,run),self.result)
        self.assertEqual(len(calls),3);self.assertNotIn('synthetic-uid',calls[1][0])
        self.assertIn(b'synthetic-uid',calls[1][1]['input'])
    def test_wrong_identity_rejected_before_exec(self):
        for part,key,value in [('metadata','uid','other'),('metadata','deletionTimestamp','now'),('status','phase','Pending')]:
            pod=copy.deepcopy(self.pod);pod[part][key]=value
            run,calls=self.runner([pod])
            with self.assertRaises(ValueError):bridge.execute(self.args,self.request,run)
            self.assertEqual(len(calls),1)
    def test_container_image_uid_role_and_config_gates(self):
        for kind in ['digest','uid','container','role','control','tag','ready']:
            pod=copy.deepcopy(self.pod);c=pod['spec']['containers'][0];s=pod['status']['containerStatuses'][0]
            if kind=='digest':s['imageID']='sha256:'+'c'*64
            if kind=='uid':c['securityContext']['runAsUser']=0
            if kind=='container':s['containerID']='other'
            if kind=='role':c['env'][-1]['value']='weather'
            if kind=='control':c['env'][1]['value']='0'
            if kind=='tag':c['image']='registry/synthetic:latest'
            if kind=='ready':s['ready']=False
            run,calls=self.runner([pod])
            with self.assertRaises(ValueError):bridge.execute(self.args,self.request,run)
            self.assertEqual(len(calls),1)
    def test_post_exec_restart_is_unconfirmed(self):
        after=copy.deepcopy(self.pod);after['status']['containerStatuses'][0]['restartCount']=1
        run,calls=self.runner([self.pod,self.result,after])
        with self.assertRaises(ValueError):bridge.execute(self.args,self.request,run)
        self.assertEqual(len(calls),3)
    def test_timeout_has_no_automatic_retry(self):
        run,calls=self.runner([self.pod,subprocess.TimeoutExpired('synthetic',10)])
        with self.assertRaises(subprocess.TimeoutExpired):bridge.execute(self.args,self.request,run)
        self.assertEqual(len(calls),2)
    def test_unknown_fields_raw_errors_and_false_cleanup_not_projected(self):
        for change in [{'status':'STOP','raw':'private'}, {'grant_absent':False},{'extra':'private'}]:
            result={**self.result,**change}
            run,_=self.runner([self.pod,result,self.pod])
            with self.assertRaises(ValueError):bridge.execute(self.args,self.request,run)
    def test_preview_has_no_cluster_or_output_side_effects(self):
        import os,tempfile
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'request.json';path.write_text(json.dumps(self.request));path.chmod(0o600)
            args=[]
            for name,value in vars(self.args).items():args+=['--'+name.replace('_','-'),value]
            output=Path(root)/'not-created.json'
            r=subprocess.run(['python3','-B',str(ROOT/'scripts/e2e_p4_runtime_bridge.py'),*args,'--request-file',str(path),
                              '--output-file',str(output)],capture_output=True,text=True)
            self.assertEqual(r.returncode,0,r.stdout);self.assertEqual(json.loads(r.stdout)['status'],'PREVIEW_ONLY')
            self.assertFalse(output.exists())
    def test_capture_is_bounded_during_read_and_stdin_timeout(self):
        with self.assertRaises(ValueError):
            bridge.bounded_run([sys.executable,'-c','import sys; sys.stdout.write("x"*65536)'])
        with self.assertRaises(subprocess.TimeoutExpired):
            bridge.bounded_run([sys.executable,'-c','import time; time.sleep(10)'],input=b'x'*16384,timeout=.05)
    def test_pod_projection_excludes_annotations_and_unrelated_env(self):
        template=bridge.pod_projection('guide')
        self.assertNotIn('.metadata.annotations',template)
        self.assertIn('E2E_VALIDATION_RUN_ID',template)
        self.assertIn('if eq .name "guide"',template)
        with self.assertRaises(ValueError):bridge.pod_projection('guide" injected')
    def test_save_uncertainty_is_not_raw_handoff_and_cannot_allocate(self):
        for failure in ['file','directory']:
            with self.subTest(failure=failure),tempfile.TemporaryDirectory() as name:
                root=Path(name).resolve();root.chmod(0o700);ledger=root/'ledger';ledger.mkdir(mode=0o700)
                script=ROOT/'scripts/e2e_p4_stage_grant.mjs'
                r=subprocess.run(['node',str(script),'init','--directory',str(ledger),'--run-id','a'*32,'--execute'],capture_output=True,text=True)
                self.assertEqual(r.returncode,0,r.stdout)
                request={**self.request,'operation':'handoff','nonce':'b'*32}
                result={'schema':'e2e.validation-runtime-handoff/v1','nonce':'b'*32,'state':{
                    'schema':'e2e.validation-runtime-state/v1','sequence':1,'idle':True,'descriptor':self.descriptor,
                    'checkpoint':{'attempts':0,'spent_usd':0,'reserved_usd':0,'stopped':False,'stage':None}}}
                import hashlib
                result['state_sha256']=hashlib.sha256(bridge.compact(result['state'])).hexdigest()
                output=root/'output.json';fd=os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);original=os.fsync
                def sync(fd):
                    is_dir=__import__('stat').S_ISDIR(os.fstat(fd).st_mode)
                    if is_dir==(failure=='directory'):raise OSError('private-sync-error')
                    original(fd)
                with patch.object(bridge.os,'fsync',side_effect=sync):
                    with self.assertRaises(OSError):bridge.persist_result(fd,root,request,result)
                self.assertEqual(json.loads(output.read_text())['schema'],'e2e.runtime-bridge-output/v1')
                args=['node',str(script),'issue','--directory',str(ledger),'--run-id','a'*32,'--request-file',str(output),
                    '--handoff-nonce','b'*32,'--grant-file',str(ledger/'grant-test.json'),'--stage','S2',
                    '--expires-at',str(int(__import__('time').time()*1000)+60000),'--execute']
                refused=subprocess.run(args,capture_output=True,text=True)
                self.assertNotEqual(refused.returncode,0);self.assertFalse((ledger/'grant-test.json').exists())
                state=subprocess.run(['node',str(script),'snapshot','--directory',str(ledger),'--run-id','a'*32],capture_output=True,text=True)
                self.assertEqual(json.loads(state.stdout)['receipt']['allocated_requests'],0)
    def test_success_receipt_required_and_bytes_bound_before_allocation(self):
        with tempfile.TemporaryDirectory() as name:
            root=Path(name).resolve();root.chmod(0o700)
            request={**self.request,'operation':'handoff','nonce':'b'*32}
            result={'schema':'e2e.validation-runtime-handoff/v1','nonce':'b'*32,'state':{
                'schema':'e2e.validation-runtime-state/v1','sequence':1,'idle':True,'descriptor':self.descriptor,
                'checkpoint':{'attempts':0,'spent_usd':0,'reserved_usd':0,'stopped':False,'stage':None}}}
            result['state_sha256']=__import__('hashlib').sha256(bridge.compact(result['state'])).hexdigest()
            output=root/'output.json';fd=os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
            receipt=bridge.persist_result(fd,root,request,result);receiptfile=root/'receipt.json'
            receiptfile.write_text(json.dumps(receipt));receiptfile.chmod(0o600)
            script=ROOT/'scripts/e2e_p4_stage_grant.mjs'
            for kind in ['nonzero','wrong_hash','reordered','value_mismatch','good']:
                ledger=root/kind;ledger.mkdir(mode=0o700)
                subprocess.run(['node',str(script),'init','--directory',str(ledger),'--run-id','a'*32,'--execute'],check=True,capture_output=True)
                saved=dict(receipt)
                changed_request=copy.deepcopy(request)
                if kind=='reordered':changed_request['expected']=dict(reversed(list(self.descriptor.items())))
                if kind=='value_mismatch':changed_request['expected']['pod_uid']='other'
                output.unlink();fd=os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
                saved=bridge.persist_result(fd,root,changed_request,result)
                if kind=='wrong_hash':saved['result_sha256']='0'*64
                receiptfile.write_text(json.dumps(saved))
                args=['node',str(script),'issue','--directory',str(ledger),'--run-id','a'*32,'--request-file',str(output),
                    '--handoff-nonce','b'*32,'--grant-file',str(ledger/'grant-test.json'),'--stage','S2',
                    '--expires-at',str(int(__import__('time').time()*1000)+60000),'--bridge-receipt-file',str(receiptfile),
                    '--bridge-exit-code','1' if kind=='nonzero' else '0','--execute']
                r=subprocess.run(args,capture_output=True,text=True)
                self.assertEqual(r.returncode==0,kind in ['good','reordered'],r.stdout)
                self.assertEqual((ledger/'grant-test.json').exists(),kind in ['good','reordered'])
    @unittest.skipUnless(shutil.which('go'), 'Go stdlib template check requires a local Go compiler')
    def test_real_go_projection_preserves_inherited_uid_and_explicit_zero(self):
        with tempfile.TemporaryDirectory() as name:
            root=Path(name)
            source=root/'check.go'
            source.write_text('''package main
import("encoding/json";"os";"text/template")
func main(){s,e:=os.ReadFile(os.Args[1]);if e!=nil{panic(e)};b,e:=os.ReadFile(os.Args[2]);if e!=nil{panic(e)};var p any;if e=json.Unmarshal(b,&p);e!=nil{panic(e)};t,e:=template.New("p").Parse(string(s));if e!=nil{panic(e)};if e=t.Execute(os.Stdout,p);e!=nil{panic(e)}}''')
            template=root/'pod.template';template.write_text(bridge.pod_projection('guide'))
            binary=root/'check'
            env={**os.environ,'GOTOOLCHAIN':'local','GOPROXY':'off','GOSUMDB':'off','GOCACHE':str(root/'cache')}
            r=subprocess.run(['go','build','-o',str(binary),str(source)],capture_output=True,text=True,env=env,timeout=90)
            self.assertEqual(r.returncode,0,r.stderr)
            for kind in ['own','inherit','zero']:
                pod=copy.deepcopy(self.pod);pod['spec']['securityContext']={'runAsUser':10001}
                if kind=='inherit':pod['spec']['containers'][0].pop('securityContext')
                if kind=='zero':pod['spec']['containers'][0]['securityContext']['runAsUser']=0
                pod['status']['containerStatuses'][0]['state']['running']['startedAt']='synthetic'
                pod['metadata']['annotations']={'large':'x'*1048576}
                pod['spec']['containers'][0]['env'].append({'name':'NEVER_COPY','value':'private-value'})
                file=root/'pod.json';file.write_text(json.dumps(pod))
                r=subprocess.run([str(binary),str(template),str(file)],capture_output=True,text=True,timeout=10)
                self.assertEqual(r.returncode,0,r.stderr);self.assertLess(len(r.stdout),16384)
                self.assertNotIn('private-value',r.stdout);self.assertNotIn('large',r.stdout)
                projected=json.loads(r.stdout)
                if kind=='zero':
                    self.assertEqual(projected['spec']['containers'][0]['securityContext']['runAsUser'],0)
                    with self.assertRaises(ValueError):bridge.target_snapshot(projected,self.args,self.descriptor)
                else:bridge.target_snapshot(projected,self.args,self.descriptor)

if __name__=='__main__':unittest.main()
