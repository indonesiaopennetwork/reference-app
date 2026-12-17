"""Compare js validate.js with the reference Python jsonschema library on every repo example."""
import json, os, subprocess, sys, re
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012
HERE = os.path.dirname(os.path.abspath(__file__))
D = lambda f: json.load(open(os.path.join(HERE, "..", "learn", "data", f + ".json")))
store, ex = D("schemas"), D("examples")
def fix(n):
    if isinstance(n, dict):
        return {k: ("urn:s:" + v if k == "$ref" else fix(v)) for k, v in n.items() if k not in ("$schema", "$id")}
    return [fix(v) for v in n] if isinstance(n, list) else n
reg = Registry().with_resources([("urn:s:" + k, Resource.from_contents(fix(v), default_specification=DRAFT202012)) for k, v in store["docs"].items()])
def errs(schema, value):
    return list(Draft202012Validator(fix(schema), registry=reg).iter_errors(value))
js = json.loads(subprocess.check_output(["node", os.path.join(HERE, "dump_validation.mjs")]))
def packs(n, out):
    if isinstance(n, dict):
        t = n.get("@type")
        if isinstance(t, str) and t in store["packs"]:
            out.append((t, errs({"$ref": store["packs"][t]["ref"]}, n)))
        for v in n.values(): packs(v, out)
    elif isinstance(n, list):
        for v in n: packs(v, out)
    return out
bad = 0
for i, e in ex.items():
    a = e["data"].get("context", {}).get("action")
    api = store["actions"].get("catalog/publish" if a == "publish" else a)
    env_py = bool(errs(api["schema"], e["data"])) if api else True
    pack_py = any(x for _, x in packs(e["data"], []))
    env_js = bool(js[i]["envelope"]); pack_js = any(x["keyword"] != "@type" for x in js[i]["packs"])
    if env_py != env_js or pack_py != pack_js:
        bad += 1
        print("DISAGREE", i, "envelope py/js", env_py, env_js, "packs py/js", pack_py, pack_js)
print(f"{len(ex)} examples, {bad} disagreements")
sys.exit(1 if bad else 0)
