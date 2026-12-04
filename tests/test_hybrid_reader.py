"""Dependency-free tests of actual parser and scan route with mocked infrastructure.
Run from project root: python tests/test_reader_v20.py
No real ID images or database are used.
"""
import ast, re, json, math, base64, subprocess, sys, os, unittest
from pathlib import Path
from datetime import date
from types import SimpleNamespace
from unittest.mock import Mock
ROOT = Path(__file__).resolve().parents[1]
tree = ast.Module(body=[n for file in ('identity_ocr.py','identity_routes.py','config.py') for n in ast.parse((ROOT/file).read_text(encoding='utf-8')).body], type_ignores=[])
constants = {'ID_TYPES','ID_TYPE_SCHEMAS','ID_TYPE_KEYWORDS','OCR_FIELD_LABELS','IDENTITY_MONTHS','OCR_LABEL_PATTERNS','OCR_NAME_COMPONENTS','OCR_UI_NOISE','_PH_LABELS','IDENTITY_BUILD','VERIFY_MAX_ATTEMPTS','NAME_KEYS','FIELD_KEYS'}
functions = {'identity_clean','parse_identity_date','detect_identity_type','parse_mrz_date','extract_national_number','parse_identity_ocr','philid_components','reconcile_printed_fields','age_from_dob','normalize_identity_number','valid_identity_number','identity_field_problems','parse_descriptor','verify_scan','verify_update_fields','hybrid_identity_fields','verification_request','scanned_full_name','checked_mrz','structured_fields','separate_qr_names','clean_field_crop','crop_fields','labeled_name_fields','merge_scan_fields','consensus_identity_fields'}
nodes=[]
for n in tree.body:
    if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id in constants for t in n.targets): nodes.append(n)
    if isinstance(n,ast.FunctionDef) and n.name in functions:
        n.decorator_list=[]; nodes.append(n)
ns=dict(re=re,json=json,math=math,date=date,today=lambda:date(2026,12,4),base64=base64,subprocess=subprocess,sys=sys,os=os,BASE_DIR=str(ROOT))
exec(compile(ast.Module(body=nodes,type_ignores=[]),str(ROOT/'app.py'),'exec'),ns)
PN='Philippine National ID'; DL="Driver's License"
class ReaderTests(unittest.TestCase):
    def test_number_formats(self):
        for text in ['1234-5678-9012-3456','1234 5678 9012 3456','1234567890123456','1234 5678\n9012 3456']:
            self.assertEqual(ns['extract_national_number'](text),'1234-5678-9012-3456')
    def test_no_guessing(self):
        for text in ['1234-5678-9O12-3456','1234-5678-9012','1234-5678-9012-3456\n9876-5432-1098-7654']:
            self.assertEqual(ns['extract_national_number'](text),'')
    def test_address(self):
        for label in ['Address']:
            fields=ns['parse_identity_ocr'](f"DRIVER'S LICENSE\n{label}: Poblacion\nCavite\nNationality: Filipino\nLicense No: A12-34-567890",DL)
            self.assertEqual(fields['address'],'Poblacion, Cavite')
    def test_name(self):
        text='PHILIPPINE NATIONAL ID\nLast Name / Apelyido\nDELA CRUZ\nGiven Names / Mga Pangalan\nANA MARIE\nMiddle Name / Gitnang Apelyido\nSANTOS\nDate of Birth\n1994-08-12'
        fields=ns['parse_identity_ocr'](text,PN)
        self.assertEqual(fields['full_name'],'ANA MARIE SANTOS DELA CRUZ')
    def route(self,text,kind,descriptor=None,build=None):
        ns['current_verification']=lambda:dict(id=1,is_demo=False,status='Pending',stage='upload',scan_attempts=0)
        ns['verification_payload']=lambda v:dict(reader_build=build if build is not None else ns['IDENTITY_BUILD'],ocr_text=text,id_type=kind,id_descriptor=descriptor)
        ns['subprocess']=SimpleNamespace(run=lambda *a,**kw:SimpleNamespace(stdout=json.dumps({'text':text})),PIPE=-1,DEVNULL=-3,TimeoutExpired=subprocess.TimeoutExpired,CalledProcessError=subprocess.CalledProcessError)
        ns['verify_json_error']=lambda msg,status=422,**kw: (dict(error=msg,**kw),status)
        ns['update_identity_record']=Mock();ns['jsonify']=lambda **kw: (kw,200)
        return ns['verify_scan']()
    def test_missing_number_review(self):
        body,status=self.route('PHILIPPINE NATIONAL ID\nFull Name: ANA DELA CRUZ\nDate of Birth: 1994-08-12\nAddress: Cavite',PN,[.1]*128)
        self.assertEqual(status,200);self.assertIn('id_number',[k for k,v in body['fields'].items() if not v]);self.assertEqual(body['stage'],'scan')
    def test_missing_address_review(self):
        body,status=self.route("DRIVER'S LICENSE\nFull Name: ANA DELA CRUZ\nLicense No: A12-34-567890\nDate of Birth: 1994-08-12\nExpiry: 2029-08-12",DL,[.1]*128)
        self.assertEqual(status,200);self.assertIn('address',[k for k,v in body['fields'].items() if not v])
    def test_no_portrait(self):
        self.assertEqual(self.route('PHILIPPINE NATIONAL ID',PN)[1],422)
    def test_specimen(self):
        self.assertEqual(self.route('PHILIPPINE NATIONAL ID SPECIMEN',PN,[.1]*128)[1],422)
    def test_old_build(self):
        self.assertEqual(self.route('PHILIPPINE NATIONAL ID',PN,[.1]*128,'old')[1],409)
    def test_empty_text(self):
        # V30 intentionally permits manual review after a readable portrait.
        self.assertEqual(self.route('',PN,[.1]*128)[1],200)
    def test_qr_merge(self):
        qr=json.dumps({'subject':{'firstName':'ANA','lastName':'DELA CRUZ','birthDate':'1994-08-12','PCN':'1234567890123456'}})
        fields,sources,conflicts=ns['hybrid_identity_fields']('PHILIPPINE NATIONAL ID\nAddress: Cavite',PN,qr)
        self.assertEqual(fields['full_name'],'ANA DELA CRUZ'); self.assertEqual(fields['address'],'Cavite'); self.assertEqual(sources['full_name'],'QR (unverified)'); self.assertFalse(conflicts)
    def test_qr_conflict(self):
        qr=json.dumps({'firstName':'ANA','lastName':'DELA CRUZ','PCN':'1234567890123456'})
        fields,sources,conflicts=ns['hybrid_identity_fields']('PHILIPPINE NATIONAL ID\nFull Name: MARIA SANTOS',PN,qr)
        self.assertEqual(fields['full_name'],''); self.assertIn('full_name',conflicts)
    def test_url_fallback(self):
        fields,sources,conflicts=ns['hybrid_identity_fields']('PHILIPPINE NATIONAL ID\nFull Name: ANA DELA CRUZ',PN,'https://example.com')
        self.assertEqual(fields['full_name'],'ANA DELA CRUZ'); self.assertEqual(sources['full_name'],'OCR')
if __name__=='__main__': unittest.main(verbosity=2)
