#!/usr/bin/env python3
"""PROTOTYPE: turns the agent's real DUH Decision proposal (#121) into data.json. python3 make-data.py <research> <health json>
The questions come from the agent's reply, which has them only in chat. Closes are CEEWire's, read on 2027-01-01."""
import importlib.util, json, os, re, sys, yaml
R, H = sys.argv[1:3]; D = f"{R}/dossiers/DUH"; here = os.path.dirname(os.path.abspath(__file__))
src = open(f"{here}/../prototype-thesis-tab/make-data.py").read()
ns = {"re": re, "os": os}; exec(src[src.index("def rows("):src.index("def thesis(")], ns); rows, fields, bare = ns["rows"], ns["fields"], ns["bare"]
text = open(f"{D}/proposals/2026-12-28-decision-buy.md").read()
fm, body = re.match(r"---\n(.*?)\n---\n(.*)", text, re.S).groups(); fm = yaml.safe_load(re.sub(r"(date|research_cutoff): ([\d-]+)", r'\1: "\2"', fm))
health = json.load(open(H))
sec = lambda h: re.search(rf"^##+ {re.escape(h)}\n(.*?)(?=^##|\Z|^\[\^)", body, re.S | re.M)[1].strip()
table = lambda s: [[c.strip() for c in l.strip().strip("|").split("|")] for l in s.splitlines() if l.startswith("|")][2:]
sources, cache = {}, {}
for label, d in re.findall(r"^\[\^([^\]]+)\]: (.*)$", body, re.M):
    f = fields(d); h = health.get(label, dict(state="verified", detail="", markers=[])); states = [m["state"] for m in h["markers"]] or [h["state"]]
    s = dict(state="verified" if "verified" in states else h["state"], marks=states, detail=h["detail"].replace("The cited the cited", "The cited"))
    if "calc" in f:
        path, id = f["calc"].split("#"); row = cache.setdefault(path, rows(f"{D}/{path}")).get(id, {})
        s.update(kind="calc", title=bare(row.get("what") or id), where=f"{path.split('/')[-1]} · {id}", formula=row.get("formula", ""), result=" ".join(filter(None, [bare(row.get("result")), row.get("unit", "")])))
    elif "analyst" in f: s.update(kind="analyst", title="Your own figure", where=f["title"])
    else: s.update(kind="data" if "dataset" in f and "doc" not in f else "document", title=f.get("title", label), where=" · ".join(filter(None, [f.get("provider"), f"p. {f['page']}" if "page" in f else None, f.get("period"), f"filed {f['filed'][:10]}" if "filed" in f else None])))
    sources[label] = s
out = dict(action=fm["action"], size="1%", below=fm["entry"]["below"], stop=fm["exit"]["stop"], price=fm["price"]["value"], priceDate=fm["price"]["date"],
  rationale=sec("Rationale"),
  tests=[dict(name=a, result=b.strip("*"), text=c, flag="Flag" in b or "thin" in b) for a, b, c in table(sec("Test against the Thesis"))],
  kill=[dict(id=a, text=b, status=c.strip("*"), evidence=d) for a, b, c, d in table(sec("Kill criteria"))],
  argues=[re.sub(r"^\d+\. ", "", l) for l in sec("What argues against the decision").splitlines() if l],
  questions=[
    dict(id="q1", question="Lower the entry limit to EUR 10.60 or below?", assumed="No, it kept your EUR 11.00. Above 10.60, the loss to the stop is larger than the gain to the low end of fair value.", changes=True, answer="", status="open"),
    dict(id="q2", question="Does EUR 8.50 mean a sale, or a review of the Thesis?", assumed="It’s recorded only as a stop. Selling pressure alone could reach it while every Pillar still holds.", changes=False, answer="", status="open"),
    dict(id="q3", question="What is 1% of your portfolio in EUR?", assumed="Unknown, so it can’t say how many days of volume the purchase would take.", changes=False, answer="", status="open")],
  sources=sources,
  closes={"2026-11-20":"11.00","2026-11-23":"11.15","2026-11-24":"10.95","2026-11-25":"10.60","2026-11-26":"10.95","2026-11-27":"10.90","2026-11-30":"11.30","2026-12-01":"10.05","2026-12-02":"10.20","2026-12-03":"10.65","2026-12-04":"11.40","2026-12-07":"11.35","2026-12-08":"11.00","2026-12-09":"10.50","2026-12-10":"10.50","2026-12-11":"10.50","2026-12-14":"10.50","2026-12-15":"10.50","2026-12-16":"10.50","2026-12-17":"10.50","2026-12-18":"10.40","2026-12-21":"10.00","2026-12-22":"10.00","2026-12-23":"10.20","2026-12-29":"10.05","2026-12-30":"10.20"})
json.dump(out, open(f"{here}/data.json", "w"), ensure_ascii=False, indent=1)
print(len(sources), {k: [s["state"] for s in sources.values()].count(k) for k in {s["state"] for s in sources.values()}}, len(out["tests"]), len(out["kill"]), len(out["argues"]), [k for k, s in sources.items() if set(s["marks"]) & {"broken", "toCheck"}], [k for k,s in sources.items() if s["kind"]=="calc" and not s["result"]])
