#!/usr/bin/env python3
"""Build learn/data/*.json from a checkout of indonesiaopennetwork/ion-specs.

Usage: python3 build_spec_data.py --specs /path/to/ion-specs --release release2
Requires: PyYAML. Nothing is downloaded; everything comes from the checkout.
"""
import argparse, datetime, json, os, re, subprocess, sys
import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "learn", "data")

class Loader(yaml.SafeLoader):
    pass
# keep timestamps as strings
Loader.yaml_implicit_resolvers = {k: [r for r in v if r[0] != "tag:yaml.org,2002:timestamp"]
                                  for k, v in yaml.SafeLoader.yaml_implicit_resolvers.items()}

def load(path):
    with open(path, encoding="utf-8") as f:
        if path.endswith((".yaml", ".yml")):
            return yaml.load(f, Loader)
        return json.load(f)

def dump(name, obj):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"), default=str)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--specs", required=True)
    ap.add_argument("--release", default="release2")
    a = ap.parse_args()
    root = os.path.abspath(a.specs)
    rel = f"releases/{a.release}"
    R = os.path.join(root, rel)
    if not os.path.isdir(R):
        sys.exit(f"{R} not found")
    os.makedirs(OUT, exist_ok=True)
    git = lambda *c: subprocess.check_output(["git", "-C", root, *c], text=True).strip()
    manifest = load(os.path.join(R, "release.yaml"))
    meta = {
        "release": a.release, "status": manifest.get("status"),
        "commit": git("rev-parse", "HEAD"), "commitDate": git("log", "-1", "--format=%cs"),
        "repo": "https://github.com/indonesiaopennetwork/ion-specs",
        "base": f"https://schema.ion.id/{a.release}/", "built": datetime.date.today().isoformat(),
    }
    dump("meta.json", meta)

    # ---------- schemas: every document reachable by $ref ----------
    docs = {}
    def key_of(path):
        return os.path.relpath(path, root).replace(os.sep, "/")
    def resolve(ref, cur):
        url, _, ptr = ref.partition("#")
        if not url:
            return cur, ptr
        m = re.match(r"https://schema\.ion\.id/release\d+/(.*)", url)
        if m:
            p = os.path.join(R, m.group(1))
        elif url.startswith("http"):
            return None, ptr
        else:
            p = os.path.join(root, os.path.dirname(cur), url)
        p = os.path.normpath(p)
        if os.path.isdir(p):
            p = os.path.join(p, "schema.json")
        return (key_of(p), ptr) if os.path.isfile(p) else (None, ptr)
    missing = set()
    def add(k):
        if k in docs:
            return
        d = load(os.path.join(root, k))
        docs[k] = d
        def walk(n):
            if isinstance(n, dict):
                if isinstance(n.get("$ref"), str):
                    t, ptr = resolve(n["$ref"], k)
                    if t:
                        n["$ref"] = f"{t}#{ptr}"
                        add(t)
                    else:
                        missing.add(n["$ref"])
                for key, v in n.items():
                    if key not in ("example", "examples"):
                        walk(v)
            elif isinstance(n, list):
                for v in n:
                    walk(v)
        walk(d)

    API = f"{rel}/schema/core/api/v2.0.0/ion-beckn.yaml"
    ADD = f"{rel}/schema/core/api/v2.0.0/ion-additional.yaml"
    add(API); add(ADD)

    packs = {}
    for dirpath, _, files in os.walk(os.path.join(R, "schema")):
        if "/vendored/" in dirpath + "/" or "attributes.yaml" not in files:
            continue
        k = key_of(os.path.join(dirpath, "attributes.yaml"))
        add(k)
        for name, sch in (docs[k].get("components", {}).get("schemas", {}) or {}).items():
            t = ((sch.get("x-jsonld") or {}).get("@type"))
            if t:
                packs[t] = {"ref": f"{k}#/components/schemas/{name}", "dir": key_of(dirpath), "name": name,
                            "attachesTo": sch.get("x-beckn-attaches-to")}
    # Keep only what validation and field explanations need.
    def slim(n):
        if isinstance(n, dict):
            return {k: slim(v) for k, v in n.items()
                    if not (k.startswith("x-") and k not in ("x-jsonld",)) and k not in ("examples",)}
        if isinstance(n, list):
            return [slim(v) for v in n]
        return n
    actions = {}
    for f in (API, ADD):
        for path, item in docs[f]["paths"].items():
            post = item.get("post")
            if not post:
                continue
            sch = post["requestBody"]["content"]["application/json"]["schema"]
            actions[path.lstrip("/")] = {"file": f, "schema": slim(sch), "summary": (post.get("summary") or "").strip()}
    sdocs = {}
    for k, d in docs.items():
        if k in (API, ADD):
            sdocs[k] = {"components": {"schemas": slim(d.get("components", {}).get("schemas", {}))}}
        elif "components" in d:
            sdocs[k] = {"components": {"schemas": slim(d["components"].get("schemas", {}))}}
        else:
            sdocs[k] = slim(d)
    dump("schemas.json", {"api": API, "apiAdditional": ADD, "actions": actions, "packs": packs, "docs": sdocs,
                          "unresolved": sorted(missing)})

    # ---------- contexts ----------
    contexts = {}
    for dirpath, _, files in os.walk(os.path.join(R, "schema")):
        if "context.jsonld" in files and "/vendored/" not in dirpath + "/":
            k = key_of(dirpath)
            c = load(os.path.join(dirpath, "context.jsonld"))
            vocab = {}
            if "vocab.jsonld" in files:
                v = load(os.path.join(dirpath, "vocab.jsonld"))
                for n in v.get("@graph", []):
                    i = n.get("@id")
                    if i:
                        cm = n.get("rdfs:comment") or n.get("skos:definition")
                        if isinstance(cm, dict):
                            cm = cm.get("@value")
                        if cm:
                            vocab[i] = cm
            contexts[k] = {"context": c.get("@context"), "vocab": vocab}
    dump("contexts.json", contexts)

    # ---------- examples ----------
    examples = {}
    groups = {
        "storefront": f"examples/{a.release}/flows/trade/patterns/storefront/v1",
        "cancellation": f"examples/{a.release}/flows/trade/variants/cancellation/v1",
        "api": f"examples/{a.release}/core/api/v2.0.0/reconcilliation",
    }
    for g, d in groups.items():
        for fn in sorted(os.listdir(os.path.join(root, d))):
            if not fn.endswith(".json"):
                continue
            data = load(os.path.join(root, d, fn))
            note = data.pop("_meta", None)
            examples[f"{g}/{fn[:-5]}"] = {"path": f"{d}/{fn}", "note": (note or {}).get("description"), "data": data}
    dump("examples.json", examples)

    # ---------- flows, states, errors ----------
    def flow(p):
        return load(os.path.join(root, p))
    sf = f"{rel}/flows/trade/patterns/storefront/v1/pattern.yaml"
    cx = f"{rel}/flows/trade/variants/cancellation/v1/variant.yaml"
    st = f"{rel}/schema/extension/trade/TradePerformanceStates/v1/states.yaml"
    dump("flows.json", {
        "storefront": {"path": sf, "data": flow(sf)},
        "cancellation": {"path": cx, "data": flow(cx)},
        "states": {"path": st, "data": flow(st)["stateMachines"]},
    })
    er = load(os.path.join(R, "errors", "registry.json"))
    dump("errors.json", {"path": f"{rel}/errors/registry.json", "errors": er["errors"]})

    # ---------- file index ----------
    def kind(p):
        n = os.path.basename(p)
        if n in ("ion-beckn.yaml", "ion-additional.yaml"): return "API definition"
        if n in ("attributes.yaml", "schema.json"): return "Schema"
        if n == "context.jsonld": return "JSON-LD context"
        if n == "vocab.jsonld": return "Vocabulary"
        if p.startswith("examples/") or "/examples/" in p: return "Example"
        if "/flows/" in p: return "Business flow"
        if "/tests/" in p or n.endswith("_test.rego"): return "Test"
        if p.endswith(".rego"): return "Business rule"
        if "/errors/" in p: return "Error registry"
        if "/vendored/" in p: return "Vendored Beckn"
        if n in ("profile.json", "renderer.json"): return "Pack metadata"
        if p.startswith("docs/") or n.endswith(".md"): return "Documentation"
        if p.startswith("tools/"): return "Tooling"
        if p.startswith("policies/"): return "Policy terms"
        return "Other"
    def title(p):
        full = os.path.join(root, p)
        try:
            text = open(full, encoding="utf-8").read(6000)
        except (UnicodeDecodeError, OSError):
            return ""
        if p.endswith(".md"):
            m = re.search(r"^#\s+(.+)$", text, re.M)
            return m.group(1).strip() if m else ""
        if p.endswith((".yaml", ".yml")):
            m = re.search(r"^\s{0,2}title:\s*['\"]?(.+?)['\"]?\s*$", text, re.M)
            if m: return m.group(1)
            m = re.search(r"^#\s+(.+)$", text, re.M)
            return m.group(1).strip() if m else ""
        if p.endswith((".json", ".jsonld")):
            m = re.search(r'"(?:title|description)"\s*:\s*"([^"]{3,200})"', text)
            return m.group(1) if m else ""
        return ""
    tracked = git("ls-files").splitlines()
    files = []
    for p in tracked:
        if (p.startswith("releases/") and not p.startswith(rel + "/") and p != "releases/channels.yaml") or (p.startswith("examples/") and not p.startswith(f"examples/{a.release}/") and p != "examples/README.md"):
            continue
        files.append({"p": p, "k": kind(p), "t": title(p)})
    dump("files.json", files)
    print(f"{meta['release']} @ {meta['commit'][:7]}: {len(examples)} examples, {len(packs)} packs, "
          f"{len(sdocs)} schema documents, {len(files)} files, {len(missing)} unresolved refs")

if __name__ == "__main__":
    main()
