#!/usr/bin/env python3
"""PROTOTYPE: turns the real proposals from #121 into data.json. python3 make-data.py <research> <health folder>
Objections, questions and `suggested` aren't in those files (they predate #122): they're taken from the agent's prose and replies."""
import json, os, re, sys, yaml
R, H = sys.argv[1:3]
D = f"{R}/dossiers"

EXTRA = {
 "DUH": dict(file="2026-12-28-thesis-proposal.md", health="duh.json", suggested=["p1","p3","p4","p5"],
  objection=dict(text="Value never reaches shareholders. DUH keeps retaining profit and invests it in listed equities and low-return businesses, so the discount to book becomes permanent. A board-linked holder is already selling.", cites=["c25"]),
  questions=[
   dict(question="Do you read the Mandate as “superior franchises only”?", assumed="No. A cheap, well-capitalised bank can qualify. If yes, the consistent answer is hold until the FY2026 reports.", changes=True),
   dict(question="Can you look up Moldindconbank’s CET1, LCR and NSFR by hand in the NBM database?", assumed="The proxies hold: CET1 about 20.7%, and liquid assets cover uninsured deposits 1.34 times.", changes=True),
   dict(question="Is a 1.0% loan cost of risk the right stress?", assumed="It’s only illustrative. ROTCE then falls to 11.6%, below your 13% hurdle.", changes=False)]),
 "GOOGL-growth": dict(file="2026-12-28-thesis-proposal.md", health="thesis-proposal.json", suggested=["p2","p3","p5","x3","x5"],
  objection=dict(text="Cloud growth normalises before capex does. TPU deliveries are lumpy, and growth outside Cloud is only 11.1%, so the 20% growth test fails just as the spending peaks.", cites=["c9"]),
  questions=[
   dict(question="Is the CEO-ownership rule a veto? The Mandate says the CEO “should” own more than 10%.", assumed="No. It’s a failed condition you can waive. If it’s a veto, the verdict becomes avoid.", changes=True),
   dict(question="Does “debt levels” mean financial debt?", assumed="Yes. If you meant all liabilities, the ratio is 32.5% and that test fails too.", changes=True),
   dict(question="Do you already hold GOOGL?", assumed="No: there’s no Decision on file. Read “hold” as “do not buy”.", changes=False)]),
 "GOOGL-quality": dict(file="2026-12-28-thesis-proposal-quality-compounders-v1.md", health="quality.json", suggested=["p6","p7","p8","x10","x11","x13"],
  objection=dict(text="The AI build-out earns ordinary returns. Computing capacity becomes a commodity, chips age faster than planned, and capex turns out to be the cost of staying in the race.", cites=["p-c70"]),
  questions=[
   dict(question="Does the 2% share-count veto apply to a single fiscal year, or to a lasting trend?", assumed="To a trend. If one year is enough and FY2026 ends above 2%, the verdict becomes avoid.", changes=True),
   dict(question="Will you tolerate cash conversion below 80% while the cause is growth capex, and for how long?", assumed="Yes, until FY2028.", changes=True)]),
}

def rows(path):
    out, head = {}, None
    if not os.path.exists(path): return out
    for line in open(path):
        if not line.startswith("|"): head = None; continue
        cells = [c.strip() for c in re.split(r"(?<!\\)\|", line.strip().strip("|"))]
        if head is None: head = [c.lower() for c in cells]
        elif set(cells[0]) <= set("-: "): continue
        else: out.setdefault(cells[0], dict(zip(head, cells)))
    return out

def fields(body): return {k: v.strip().strip('"') for k, v in re.findall(r'(\w+)=("(?:[^"\\]|\\.)*"|`[^`]*`|[^;]*)', body)}
def bare(s): return re.sub(r"\[\^[^\]]+\]", "", s or "").strip()

def thesis(key):
    x = EXTRA[key]; dossier = key.split("-")[0]
    text = open(f"{D}/{dossier}/proposals/{x['file']}").read()
    fm, body = re.match(r"---\n(.*?)\n---\n(.*)", text, re.S).groups()
    fm = yaml.safe_load(re.sub(r"(expected|date|research_cutoff): ([\d-]+)", r'\1: "\2"', fm))
    defs = dict(re.findall(r"^\[\^([^\]]+)\]: (.*)$", body, re.M))
    prose = re.sub(r"^\[\^[^\]]+\]: .*\n?", "", body, flags=re.M)
    prose = re.sub(r"^> \*\*Proposal.*\n", "", prose, flags=re.M).strip()
    prose = re.sub(r"^# .*\n+", "", prose)
    hp = f"{H}/{x['health']}"; health = json.load(open(hp)) if os.path.exists(hp) else {}
    sources, cache = {}, {}
    for label, d in defs.items():
        f = fields(d); h = health.get(label, dict(state="verified", detail="", markers=[]))
        states = [m["state"] for m in h["markers"]] or [h["state"]]
        s = dict(state="verified" if "verified" in states else h["state"], marks=states, detail=h["detail"].replace("The cited the cited", "The cited"))
        if "calc" in f:
            path, id = f["calc"].split("#")
            row = cache.setdefault(path, rows(f"{D}/{dossier}/{path}")).get(id, {})
            s.update(kind="calc", title=bare(row.get("what") or row.get("input") or id), where=f"{path.split('/')[-1]} · {id}",
                     formula=row.get("formula", ""), result=" ".join(filter(None, [bare(row.get("result") or row.get("value")), row.get("unit", "")])))
        else:
            s.update(kind="web" if f.get("provider") == "web" else "data" if "dataset" in f and "doc" not in f else "document", title=f.get("title", label),
                     where=" · ".join(filter(None, [f.get("provider"), f"p. {f['page']}" if "page" in f else f.get("section"), f.get("period"), f"filed {f['filed'][:10]}" if "filed" in f else None])))
        sources[label] = s
    items = lambda name, text: [dict(id=i["id"], text=str(i[text]), cites=i.get("cites", []), **({"status": i["status"]} if "status" in i else {}), **({"expected": str(i["expected"])} if "expected" in i else {}), **({"suggested": True} if i["id"] in x["suggested"] else {})) for i in fm[name]]
    v = fm["valuation"]
    mandate = fm["mandate"]; mt = open(f"{R}/{mandate}").read() if os.path.exists(f"{R}/{mandate}") else ""
    name = re.search(r"^name: *(.*)$", mt, re.M)
    t = dict(dossier=dossier, mandate=mandate, mandateName=name.group(1).strip().strip('"') if name else mandate.split("/")[-1][:-3], verdict=fm["verdict"], conviction=fm["conviction"],
      valuation=dict(method=v["method"], low=v["fair_value"]["low"], high=v["fair_value"]["high"], currency=v["fair_value"]["currency"], price=v["price"]["value"], priceDate=str(v["price"]["date"]), cites=v["cites"], priceCite=v["price"]["cite"]),
      pillars=items("pillars","claim"), catalysts=items("catalysts","event"), kill=items("kill_criteria","condition"), objection=x["objection"],
      questions=[dict(id=f"q{i+1}", answer="", status="open", **q) for i, q in enumerate(x["questions"])], prose=prose, sources=sources, cutoff=str(fm["research_cutoff"]))
    if key == "GOOGL-quality":  # ids are counted per Thesis (#122)
        n = {**{f"p{i}": f"p{i-5}" for i in range(6, 11)}, **{f"x{i}": f"x{i-6}" for i in range(7, 14)}, "k4": "k3", "k5": "k4"}
        for i in t["pillars"] + t["catalysts"] + t["kill"]: i["id"] = n.get(i["id"], i["id"])
        t["prose"] = re.sub(r"(?<![\w^-])([pxk]\d+)(?![\w-])", lambda m: n.get(m[1], m[1]), t["prose"])
    for c in t["objection"]["cites"]: assert c in sources, (key, c)
    return t

notes = {}
for d in sorted(os.listdir(D)):
    p = f"{D}/{d}/notes"
    if os.path.isdir(p): notes[d] = [f for f in sorted(os.listdir(p)) if f.endswith(".md")]
out = dict(theses=[thesis(k) for k in EXTRA], notes=notes, mandates=[dict(path=f"mandates/{f}", name=(re.search(r"^name: *(.*)$", open(f"{R}/mandates/{f}").read(), re.M) or [0, f])[1].strip().strip('"')) for f in sorted(os.listdir(f"{R}/mandates")) if f.endswith(".md") and f != "README.md"])
json.dump(out, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "data.json"), "w"), ensure_ascii=False, indent=1)
for t in out["theses"]:
    c = {}
    for s in t["sources"].values(): c[s["state"]] = c.get(s["state"], 0) + 1
    print(t["dossier"], t["mandateName"], len(t["sources"]), c, [k for k, s in t["sources"].items() if set(s["marks"]) & {"broken", "toCheck"}], sum(1 for s in t["sources"].values() if s["kind"]=="calc" and not s["result"]))
print(out["mandates"])
