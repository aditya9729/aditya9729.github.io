#!/usr/bin/env python3
"""Build static notebook pages, then optionally publish scoped changes on main."""
import argparse
import datetime as dt
import html
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
BASE = "/robot/"
PUBLIC = "https://aditya9729.github.io"

def esc(value):
    return html.escape(str(value), quote=True)

def load(path):
    return json.loads(path.read_text(encoding="utf-8"))

def encode(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + "\n"

def save(path, content):
    if path.exists() and path.read_text(encoding="utf-8") == content:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as file:
        file.write(content)
    os.chmod(file.name, 0o644)
    os.replace(file.name, path)

def safe_slug(value):
    if not isinstance(value, str) or not SLUG.fullmatch(value):
        raise ValueError(f"Invalid paper slug: {value!r}")
    return value

def records():
    found = {}
    ids = set()
    for path in sorted((ROOT / "records").glob("*.json")):
        record = load(path)
        slug = safe_slug(record["slug"])
        if path.stem != slug or not (ROOT / "papers" / slug / "index.html").is_file():
            raise ValueError(f"Missing permanent lesson or mismatched record: {slug}")
        if not record.get("title") or any(not isinstance(record.get(k),list) for k in ("topics","embodiments","authors")):
            raise ValueError(f"Incomplete metadata: {slug}")
        identity = record.get("arxiv")
        if identity and identity in ids:
            raise ValueError(f"Duplicate arXiv identifier: {identity}")
        if identity:
            ids.add(identity)
        found[slug] = record
    return found

def shell(title, route, body, script=""):
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f8f8f2"><title>{esc(title)} · Robot Notebook</title><link rel="canonical" href="{PUBLIC}{route}"><link rel="icon" href="/robot/assets/mark.svg"><link rel="stylesheet" href="/robot/assets/site.css">{script}</head>
<body><a class="skip" href="#main">Skip to content</a><header class="topbar"><div class="barinner"><a class="brand" href="/robot/">Robot Notebook</a><nav aria-label="Notebook"><a href="/robot/">Daily brief</a><a href="/robot/#library">Archive</a><a href="/robot/add/">Add paper</a></nav></div></header>
<main class="shell" id="main">{body}</main><footer class="footer"><div class="shell"><a href="/notebook.html">Aditya Gudal’s research portfolio</a> · <a href="/robot/">Robot Notebook</a></div></footer></body></html>
"""

def datename(value):
    date = dt.date.fromisoformat(value)
    return f"{date:%B} {date.day}, {date.year}"

def validate(edition, catalog):
    day = edition["date"]
    if dt.date.fromisoformat(day).isoformat() != day:
        raise ValueError("Edition needs an ISO calendar date.")
    items = edition["items"]
    if not isinstance(items,list) or len(items) > 5 or len({e["slug"] for e in items}) != len(items):
        raise ValueError("An edition may contain up to five distinct lessons.")
    if not items:
        if not edition.get("quiet") or not edition.get("note"):
            raise ValueError("An empty edition requires an explicit verified quiet-day note.")
        return
    if not edition.get("method") or not edition.get("reason"):
        raise ValueError("Explain the lead selection and method to test.")
    for item in items:
        if safe_slug(item["slug"]) not in catalog:
            raise ValueError(f"Lesson missing from library: {item['slug']}")
        for key in ("problem","result","limitation","open"):
            if not str(item.get(key, "")).strip():
                raise ValueError(f"Missing {key} in {item['slug']}")

def snapshot(edition, catalog):
    # Freeze display metadata and link targets so old editions survive later revisions.
    result = json.loads(json.dumps(edition))
    for item in result["items"]:
        rec = catalog[item["slug"]]
        item["paper"] = {k:rec.get(k) for k in ("title","short","affiliation","version","published","revised","source","topics")}
    return result

def lesson_link(item,catalog):
    slug = item["slug"]
    version = item["paper"].get("version")
    if version and version != catalog[slug].get("version") and SLUG.fullmatch(version):
        archived = ROOT / "papers" / slug / "versions" / version / "index.html"
        if archived.is_file():
            return f"/robot/papers/{slug}/versions/{version}/"
    return f"/robot/papers/{slug}/"

def brief(edition,catalog,home=False):
    day = edition["date"]
    if not edition["items"]:
        url=f"/robot/editions/{day}/"
        method=edition.get("method","")
        follow=f'<aside class="try"><h3>One method worth testing</h3><p>{esc(method)}</p></aside>' if method else ""
        return (f'<div class="mastline"><p class="stamp">Robotics Daily Brief</p><time datetime="{day}">{esc(datename(day))} · New York</time></div>'
                f'<section class="sectionline"><h1>Quiet research day</h1><p class="lede">{esc(edition["note"])}</p>'
                f'<p><a href="/robot/#library">Browse the paper library</a> · <a href="{url}">Permanent edition link ↗</a></p></section>{follow}')
    lead = edition["items"][0]
    paper = lead["paper"]
    url = lesson_link(lead,catalog)
    label = edition.get("label","Robotics Daily Brief")
    mast = f'<div class="mastline"><p class="stamp">{esc(label)}</p><time class="stamp" datetime="{day}">{esc(datename(day))} · New York</time></div>'
    if lead["slug"]=="pixel-umi":
        art = '<figure class="plate"><div class="plate-label"><span>PIXEL-UMI</span><span>PLAN VIEW</span></div><img width="480" height="260" src="/robot/assets/reach-plate.svg" alt="Two robot arm links intersect an obstacle even though the target wrist path clears it."><figcaption>Illustrative geometry · A clear wrist path can still put an elbow through the scene.</figcaption></figure>'
    else:
        art = f'<figure class="plate metric"><div class="plate-label"><span>REPORTED EVIDENCE</span></div><blockquote class="lede">{esc(lead["result"])}</blockquote><figcaption>{esc(paper["title"])}</figcaption></figure>'
    hero = f'<section class="hero"><div><p class="eyebrow">Today’s best paper to understand</p><h1>{esc(paper.get("short") or paper["title"])}</h1><p class="lede">{esc(edition["reason"])}</p><div class="links"><a class="button" href="{url}">Open the lesson →</a><a href="#brief">Read the brief ↓</a></div></div>{art}</section>'
    rows=[]
    for i,item in enumerate(edition["items"],1):
        rec=item["paper"]
        info = []
        if rec["published"]: info.append("Paper · "+datename(rec["published"]))
        if rec["revised"]: info.append("Revised · "+datename(rec["revised"]))
        if rec["version"]: info.append(rec["version"])
        if item.get("change"): info.append(item["change"])
        rows.append(f'<li class="entry"><span class="rank" aria-hidden="true">{i:02}</span><article><h3><a href="{lesson_link(item,catalog)}">{esc(rec["title"])}</a></h3><p>{esc(item["problem"])}</p><p><b>Evidence.</b> {esc(item["result"])}</p><p><b>Limit.</b> {esc(item["limitation"])}</p><p><b>Open it for</b> {esc(item["open"])}</p><p class="meta">{esc(" · ".join(info))}</p></article></li>')
    note = f'<p class="muted">{esc(edition["note"])}</p>' if edition.get("note") else ''
    return mast+hero+f'<section class="sectionline" id="brief"><h2>Ranked daily brief</h2>{note}<ol class="entries">{"".join(rows)}</ol></section><aside class="try"><h3>One method worth testing</h3><p>{esc(edition["method"])}</p><a href="/robot/editions/{day}/">Permanent edition link ↗</a></aside>'

def library(catalog, editions):
    def options(key):
        values=sorted({v for row in catalog.values() for v in row[key]},key=str.casefold)
        return ''.join(f'<option>{esc(v)}</option>' for v in values)
    cards=[]
    for rec in sorted(catalog.values(),key=lambda r:r.get("revised") or r.get("published") or "",reverse=True):
        search=' '.join([rec["title"],rec["slug"],rec.get("arxiv") or "",rec.get("summary",""),*rec["authors"],*rec["topics"],*rec["embodiments"]]).lower()
        cards.append(f'<article class="paper" data-paper data-search="{esc(search)}" data-topics="{esc(json.dumps(rec["topics"]))}" data-embodiments="{esc(json.dumps(rec["embodiments"]))}"><p class="meta">{esc(" / ".join(rec["topics"]))}</p><h3><a href="/robot/papers/{rec["slug"]}/">{esc(rec["title"])}</a></h3><p>{esc(rec.get("summary",""))}</p><p class="meta">{esc(rec.get("published") or "Publication date unverified")} · {esc(rec.get("version") or "Version unverified")}</p></article>')
    links=''.join(f'<li><a href="/robot/editions/{e["date"]}/">{esc(datename(e["date"]))} · {esc(e.get("label","Robotics Daily Brief"))}</a></li>' for e in reversed(editions))
    return f'<section class="sectionline" id="library"><h2>Paper library</h2><form class="filterbar" role="search"><label>Search papers<input name="q" type="search" placeholder="Title, author or method"></label><label>Topic<select name="topic"><option value="">All topics</option>{options("topics")}</select></label><label>Embodiment<select name="embodiment"><option value="">All embodiments</option>{options("embodiments")}</select></label></form><p class="meta" role="status" id="library-status">{len(cards)} papers</p><div class="booklist">{"".join(cards)}</div></section><section class="sectionline" id="editions"><h2>Daily editions</h2><ul class="editionlist">{links}</ul></section>'

def build(edition=None):
    catalog=records()
    editions_folder=ROOT/'editions'
    editions=[load(p) for p in sorted(editions_folder.glob('????-??-??/edition.json'))]
    for entry in editions:
        validate(entry,catalog)
    if edition is not None:
        validate(edition,catalog)
        old = next((v for v in editions if v["date"]==edition["date"]),None)
        if old:
            unfreeze = json.loads(json.dumps(old))
            for item in unfreeze["items"]: item.pop("paper",None)
            if edition not in (unfreeze,old): raise ValueError("Dated edition already exists with different content. Its permanent published copy is preserved.")
        else:
            editions.append(snapshot(edition,catalog))
    editions.sort(key=lambda e:e["date"])
    if not editions: raise ValueError("Seed a dated edition before building.")
    # Prepare the complete output before any writes. Git publishes it in one commit.
    output={}
    for ed in editions:
        day=ed['date']
        edition_dir=editions_folder/day
        output[edition_dir/'edition.json']=encode(ed)
        output[edition_dir/'index.html']=shell(datename(day),f"/robot/editions/{day}/",brief(ed,catalog))
    home=brief(editions[-1],catalog,True)+library(catalog,editions)
    output[ROOT/'index.html']=shell("Daily robotics research","/robot/",home,'<script defer src="/robot/assets/library.js"></script>')
    for path,content in output.items(): save(path,content)

def scoped_paths(slugs):
    paths=['robot/index.html','robot/editions']
    for slug in slugs:
        paths.extend([f'robot/records/{slug}.json',f'robot/papers/{slug}'])
    return paths

def bundle(path, slugs, label):
    """Export only changed public text for the authenticated GitHub connector."""
    root=ROOT.parent
    path=path.resolve()
    if path.is_relative_to(root):
        raise ValueError('Save the publication bundle outside the repository.')
    def git(*args):
        return subprocess.check_output(['git','-C',str(root),*args],text=True)
    scopes=scoped_paths(slugs)
    files=set(git('diff','--name-only','HEAD','--',*scopes).splitlines())
    files.update(git('ls-files','--others','--exclude-standard','--',*scopes).splitlines())
    entries=[]
    for name in sorted(files):
        f=root/name
        if not f.is_file() or f.is_symlink() or f.suffix not in {'.html','.js','.css','.svg','.json'}:
            raise ValueError(f'Review unsupported public change: {name}')
        entries.append({'path':name,'mode':'100644','type':'blob','content':f.read_text(encoding='utf-8')})
    save(path,encode({'repository':'aditya9729/aditya9729.github.io','branch':'main',
        'parent':git('rev-parse','HEAD').strip(),'base_tree':git('rev-parse','HEAD^{tree}').strip(),
        'message':label,'tree_elements':entries}))
    print(f'Prepared {len(entries)} changed public files for GitHub publication.')

def publish(slugs, label):
    root=ROOT.parent
    def git(*args,capture=False,check=True):
        return subprocess.run(['git','-C',str(root),*args],text=True,stdout=subprocess.PIPE if capture else None,check=check)
    if git('branch','--show-current',capture=True).stdout.strip()!='main':
        raise ValueError("Publish from a checkout of main.")
    if git('diff','--cached','--quiet',check=False).returncode:
        raise ValueError("Commit or unstage existing indexed changes before publishing.")
    paths=scoped_paths(slugs)
    git('add','--',*paths)
    if git('diff','--cached','--quiet',check=False).returncode:
        git('commit','-m',label,'--',*paths)
    # A non-fast-forward push fails closed. A fresh fetch/rebase and rebuild is safe.
    git('push','origin','HEAD:main')

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    sub=ap.add_subparsers(dest='op',required=True)
    sub.add_parser('build')
    lib=sub.add_parser('library')
    lib.add_argument('slug',type=safe_slug)
    daily=sub.add_parser('edition')
    daily.add_argument('json',type=Path)
    for p in (daily,lib):
        mode=p.add_mutually_exclusive_group()
        mode.add_argument('--push',action='store_true')
        mode.add_argument('--bundle',type=Path,help='Export source-verified public changes for a connected GitHub publisher')
    args=ap.parse_args()
    if args.op=='library' and args.slug not in records(): ap.error('Missing paper record')
    edition=load(args.json) if args.op=='edition' else None
    build(edition)
    if getattr(args,'push',False) or getattr(args,'bundle',None):
        slugs=[i['slug'] for i in edition['items']] if edition else [args.slug]
        label='Publish robotics edition '+edition['date'] if edition else 'Publish robotics lesson '+args.slug
        if args.push: publish(slugs,label)
        else: bundle(args.bundle,slugs,label)

if __name__=='__main__':
    try: main()
    except (ValueError,KeyError,OSError,subprocess.SubprocessError) as error:
        raise SystemExit(f"Notebook publication stopped: {error}") from error
