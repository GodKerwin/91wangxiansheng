#!/usr/bin/env python3
"""Ensure local QA matches DO runtime and can never carry a remote AI binding."""
import pathlib,tomllib
root=pathlib.Path(__file__).resolve().parent.parent
prod=tomllib.loads((root/'wrangler.toml').read_text())
qa=tomllib.loads((root/'qa/wrangler.local.toml').read_text())
for k in ('compatibility_date','durable_objects','migrations'):
    assert prod[k]==qa[k],f"QA runtime drift: {k}"
assert qa['main']=='../src/index.js' and qa['assets']['directory']=='../public'
assert qa['assets']['binding']==prod['assets']['binding']
assert qa['assets']['run_worker_first']==prod['assets']['run_worker_first']
assert set(qa)=={'name','main','compatibility_date','assets','durable_objects','migrations'},'unexpected QA binding/route'
assert qa['name']!=prod['name']
print("PASS isolated QA configuration: runtime parity, no routes/remote bindings")
