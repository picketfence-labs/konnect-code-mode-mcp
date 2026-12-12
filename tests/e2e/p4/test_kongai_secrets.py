import copy
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
import json
import subprocess
import sys

HELPER=Path(__file__).resolve().parents[3]/'scripts/e2e_p4_kongai_secrets.py'
spec=importlib.util.spec_from_file_location('secret_helper',HELPER)
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def change():
 return {'resource_ref':'e2e-kongai-gemini-key','resource_type':'ai_gateway_config_store_secret','action':'CREATE',
  'namespace':module.PROJECT,'parent':{'id':'store-fixture'},'protecting_parent':{'resource_id':'gateway-fixture'},
  'fields':{'key':'gemini-api-key'},'secret_writes':[{'field':'/value','expression':{'parts':[{'source':{
   'kind':'env','reference':'E2E_KONGAI_GEMINI_API_KEY'}}]}}]}

class SecretBoundary(unittest.TestCase):
 def test_only_new_named_keys_in_bound_store(self):
  self.assertEqual(module.validate_plan({'changes':[change()]},'gateway-fixture','store-fixture'),{'e2e-kongai-gemini-key'})
  self.assertEqual(module.validate_plan({'changes':[]},'gateway-fixture','store-fixture'),set())
 def test_rotation_other_scope_or_extra_resource_rejected(self):
  for patch in [{'action':'UPDATE'},{'namespace':'shared'},{'parent':{'id':'another-store'}},
                {'protecting_parent':{'resource_id':'another-gateway'}},{'resource_type':'ai_gateway_model'}]:
   with self.subTest(patch=patch),self.assertRaises(ValueError):module.validate_plan({'changes':[{**change(),**patch}]},'gateway-fixture','store-fixture')
 def test_literal_or_unrelated_secret_source_rejected(self):
  for patch in [{'fields':{'key':'gemini-api-key','value':'SYNTH_SECRET_ONLY'}},
                {'secret_writes':[{'field':'/value','expression':{'parts':[{'literal':'SYNTH_SECRET_ONLY'}]}}]}]:
   with self.subTest(patch=patch),self.assertRaises(ValueError):module.validate_plan({'changes':[{**change(),**patch}]},'gateway-fixture','store-fixture')
  with self.assertRaises(ValueError):module.validate_plan({'changes':[change(),change()]},'gateway-fixture','store-fixture')
 def test_owner_only_file_and_unmodified_source(self):
  with tempfile.TemporaryDirectory() as directory:
   p=Path(directory)/'key';p.write_text('fixture-key-only\n');p.chmod(0o600)
   self.assertEqual(module.private_key_file(p),'fixture-key-only')
   self.assertEqual(p.read_text(),'fixture-key-only\n')
   p.chmod(0o644)
   with self.assertRaises(ValueError):module.private_key_file(p)
 def test_symlink_and_invalid_values_fail_closed(self):
  with tempfile.TemporaryDirectory() as directory:
   p=Path(directory)/'key';p.write_text('fixture-key-only');p.chmod(0o600)
   link=Path(directory)/'link';link.symlink_to(p)
   with self.assertRaises(OSError):module.private_key_file(link)
  for value in [None,'','secret\nsecond-line','Bearer fixture', '{"key":"fixture"}', '\x00']:
   with self.subTest(value_type=type(value).__name__),self.assertRaises(ValueError):module.key_value(value)

 def fixture_cli(self,directory):
  root=Path(directory);fake=root/'kongctl';plan={'changes':[]}
  for ref,(key,variable) in module.SOURCES.items():
   item=change();item['resource_ref']=ref;item['fields']={'key':key}
   item['secret_writes'][0]['expression']['parts'][0]['source']['reference']=variable
   plan['changes'].append(item)
  fake.write_text('#!'+sys.executable+'\n'+'''import os,json,sys
from pathlib import Path
args=sys.argv[1:];root=Path(__file__).parent
action=next(x for x in args if x in ['version','get','plan','apply'])
if action=='version':print('1.30.0')
elif action=='get':
 print(json.dumps({'id':'store-fixture','name':'e2e-kongai'} if 'config-stores' in args else {'id':'gateway-fixture','name':'agent-mcp-e2e-demo','labels':{'KONGCTL-namespace':'agent-mcp-e2e-demo'}}))
elif action=='plan':
 path=Path(args[args.index('--output-file')+1]);path.write_text(json.dumps({'changes':[]} if (root/'applied').exists() else PLAN))
elif action=='apply':
 assert os.environ['E2E_KONGAI_GEMINI_API_KEY']=='SYNTH_GEMINI_PRIVATE'
 assert os.environ['E2E_KONGAI_OPUS_API_KEY']=='SYNTH_OPUS_PRIVATE'
 assert all('SYNTH_' not in x for x in args)
 (root/'applied').write_text('true')
 summary={'applied':2,'failed':0,'skipped':0,'total_changes':2}
 report=Path(args[args.index('--execution-report-file')+1])
 report.write_text(json.dumps({'summary':summary,'unsafe_extra':os.environ['E2E_KONGAI_GEMINI_API_KEY']}))
 print(json.dumps({'summary':summary}))
'''.replace('PLAN',repr(plan)))
  fake.chmod(0o700);return fake

 def run_fixture(self,root,complete):
  fake=self.fixture_cli(root);env=dict(os.environ)
  env.update({'KONNECT_PAT':'fixture-admin','KONNECT_TOKEN':'fixture-admin','E2E_KONGAI_GEMINI_API_KEY':'SYNTH_GEMINI_PRIVATE'})
  env.pop('E2E_KONGAI_OPUS_API_KEY',None)
  if complete:env['E2E_KONGAI_OPUS_API_KEY']='SYNTH_OPUS_PRIVATE'
  output=Path(root)/'output'
  result=subprocess.run([sys.executable,'-B',str(HELPER),
   '--kongctl',str(fake),'--gateway-id','gateway-fixture','--store-id','store-fixture','--repo-root',str(Path(root)/'repo'),
   '--output-dir',str(output),'--apply'],env=env,capture_output=True,text=True)
  return result,output

 def test_apply_fixture_never_keeps_values_in_plan_output_or_receipt(self):
  with tempfile.TemporaryDirectory() as root:
   result,output=self.run_fixture(root,True)
   self.assertEqual(result.returncode,0,result.stderr)
   self.assertTrue((Path(root)/'applied').exists())
   receipt=json.loads((output/'receipt.json').read_text())
   self.assertEqual(receipt['applied_count'],2);self.assertEqual(receipt['post_plan_changes'],0)
   self.assertFalse((output/'execution-transient.json').exists())
   remaining=result.stdout+result.stderr+''.join(p.read_text() for p in output.iterdir() if p.is_file())
   self.assertNotIn('SYNTH_GEMINI_PRIVATE',remaining);self.assertNotIn('SYNTH_OPUS_PRIVATE',remaining)

 def test_missing_second_input_stops_before_any_secret_write(self):
  with tempfile.TemporaryDirectory() as root:
   result,output=self.run_fixture(root,False)
   self.assertNotEqual(result.returncode,0)
   self.assertFalse((Path(root)/'applied').exists())
   self.assertNotIn('SYNTH_GEMINI_PRIVATE',result.stdout+result.stderr)

if __name__=='__main__':unittest.main()
