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
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f7f6f1"><meta name="description" content="A robotics engineering notebook. Understand the method, inspect the evidence, and leave with an experiment."><title>{esc(title)} · Robot Notebook</title><link rel="canonical" href="{PUBLIC}{route}"><link rel="icon" href="/robot/assets/mark.svg"><link rel="stylesheet" href="/robot/assets/site.css">{script}<link rel="stylesheet" href="/robot/assets/notebook.css?v=20261213"></head>
<body><a class="skip" href="#main">Skip to content</a><header class="topbar"><div class="barinner"><a class="brand" href="/robot/">Robot Notebook</a><nav aria-label="Notebook"><a href="/robot/">Today</a><a href="/robot/#library">Papers</a><a href="/robot/concepts/">Concepts</a><a href="/robot/radar/">Radar</a><a href="/robot/magazine/">Magazine</a><a href="/robot/deployments/">Deployments</a><a href="/robot/add/">Add paper +</a></nav></div></header>
<main class="shell" id="main">{body}</main><footer class="footer"><div class="shell"><span>Read the method. Check the evidence. Try an experiment.</span><a href="/notebook.html">Aditya Gudal’s research portfolio ↗</a></div></footer></body></html>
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
    elif lead["slug"] == "atlas":
        art = '<figure class="plate atlas-plate"><div class="plate-label"><span>ATLAS · CAMERA GEOMETRY</span><span>ILLUSTRATIVE</span></div><img width="520" height="310" src="/robot/assets/atlas-views.svg" alt="Two observed views constrain a box, while Atlas predicts a third view from a requested camera pose."><figcaption>A new viewpoint has to agree with the geometry in the views you already have.</figcaption></figure>'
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
    overview = (f'<div class="library-overview"><span>{len(catalog)} papers in the library</span><a href="/robot/concepts/">Learn the prerequisite concepts ↗</a><a href="/robot/#library">Find your next paper ↓</a></div>' if home else '')
    brief_heading = edition.get('brief_heading', 'Ranked daily brief')
    return mast+hero+overview+f'<section class="sectionline" id="brief"><h2>{esc(brief_heading)}</h2>{note}<ol class="entries">{"".join(rows)}</ol></section><aside class="try"><p class="eyebrow">From reading to implementation</p><h3>One method worth testing</h3><p>{esc(edition["method"])}</p><a href="/robot/editions/{day}/">Permanent edition link ↗</a></aside>'

def library(catalog, editions):
    def options(key):
        values=sorted({v for row in catalog.values() for v in row[key]},key=str.casefold)
        return ''.join(f'<option>{esc(v)}</option>' for v in values)
    cards = []
    ordered = sorted(catalog.values(), key=lambda r:r.get('revised') or r.get('published') or '', reverse=True)
    for rec in ordered:
        slug = rec['slug']
        short = rec.get('short') or rec['title']
        search = ' '.join([rec['title'], short, slug, rec.get('arxiv') or '', rec.get('summary',''), *rec['authors'], *rec['topics'], *rec['embodiments']]).lower()
        dates = 'Published ' + (rec.get('published') or 'date unverified')
        if rec.get('revised'):
            dates += ' · revised ' + rec['revised']
        venue = rec.get('venue') or rec.get('version') or 'Status in lesson'
        cards.append(f'''<article class="paper" data-paper data-slug="{slug}" data-search="{esc(search)}" data-topics="{esc(json.dumps(rec['topics']))}" data-embodiments="{esc(json.dumps(rec['embodiments']))}">
<p class="paper-category meta">{esc(' / '.join(rec['topics'][:2]))}</p>
<h3><a href="/robot/papers/{slug}/">{esc(short)}</a></h3>
<p>{esc(rec.get('summary',''))}</p><p class="meta">{esc(venue)}<br>{esc(dates)}</p>
<span class="paper-status" data-reading-status></span>
<div class="paper-bottom"><a href="/robot/papers/{slug}/">Read the lesson ↗</a><button class="save-paper" type="button" data-save="{slug}" aria-label="Save {esc(short)}" aria-pressed="false">Save</button></div></article>''')
    links=''.join(f'<li><a href="/robot/editions/{e["date"]}/">{esc(datename(e["date"]))} · {esc(e.get("label","Robotics Daily Brief"))}</a></li>' for e in reversed(editions))
    return learning_paths() + f'''<section class="sectionline" id="library"><span id="archive"></span>
<div class="section-heading"><h2>The paper library</h2><p class="muted">Methods, evidence, and an experiment to run. Save a lesson to return to it.</p></div>
<form class="filterbar" role="search"><label>Search papers<input name="q" type="search" placeholder="Try UMI, cloth, geometry, or RL" autocomplete="off"></label><label>Topic<select name="topic"><option value="">All topics</option>{options('topics')}</select></label><label>Embodiment<select name="embodiment"><option value="">All embodiments</option>{options('embodiments')}</select></label></form>
<div class="filter-status"><p class="meta" role="status" id="library-status">{len(cards)} papers</p><div class="filter-actions"><button type="button" class="secondary" id="saved-filter" aria-pressed="false">Saved</button><button type="button" class="secondary" id="unread-filter" aria-pressed="false">Unread</button><button type="button" class="secondary" id="clear-filters">Clear filters</button></div></div>
<div class="booklist">{''.join(cards)}</div><div id="empty-library" class="empty-library" hidden><h3>No matching papers</h3><p>Try a broader search or clear your filters.</p></div>
<p class="meta" id="storage-status">Saved papers and reading progress stay on this browser.</p></section>
<section class="sectionline" id="editions"><div class="section-heading"><h2>Past editions</h2><p class="muted">Every selection keeps its original publication dates and permanent link.</p></div><ul class="editionlist">{links}</ul></section>'''

def research_focus():
    focus = load(ROOT / 'research-focus.json')
    groups = ''.join('<article><h3>'+esc(group['title'])+'</h3><p class="focus-topics">'+esc(' · '.join(group['topics']))+'</p><p>'+esc(group['detail'])+'</p></article>' for group in focus['groups'])
    return '<section class="research-focus" id="research-focus"><div class="focus-heading"><div><p class="eyebrow">The research focus</p><h2>'+esc(focus['platform'])+'</h2></div><a class="radar-link" href="/robot/radar/">Open the research radar ↗</a></div><p>'+esc(focus['description'])+'</p><details><summary>Coverage across the whole system</summary><div class="focus-grid">'+groups+'</div></details><p class="meta">Daily: selected papers and complete lessons. Radar every 8 hours: source links, short summaries, competitor developments and ideas. Publication dates stay separate from discovery dates.</p></section>'

def learning_paths():
    return '''<section class="sectionline" id="learning"><div class="section-heading"><h2>Find your way into a paper</h2><a href="/robot/concepts/">All concepts ↗</a></div><div class="learning-paths">
<article class="path-card"><h3>From a human demo to robot motion</h3><p>Start with camera frames, then retarget a grasp and account for the robot’s whole body.</p><a href="/robot/concepts/camera-frames/">Camera frames</a> · <a href="/robot/papers/universal-manipulation-interface-2402-10329/">UMI</a> · <a href="/robot/papers/pixel-umi/">Pixel-UMI</a></article>
<article class="path-card"><h3>From pixels to a usable world</h3><p>Understand metric scale, learn what changes with viewpoint, and test a scene’s mechanics.</p><a href="/robot/concepts/metric-scale/">Metric scale</a> · <a href="/robot/papers/atlas/">Atlas</a> · <a href="/robot/papers/r-hdlo/">R-HDLO</a></article>
<article class="path-card"><h3>From a policy to reliable execution</h3><p>Follow an action chunk, budget its delay, and use failures to improve the next rollout.</p><a href="/robot/concepts/action-chunks/">Action chunks</a> · <a href="/robot/papers/far/">FAR</a> · <a href="/robot/papers/replay-and-reinforce/">Replay &amp; Reinforce</a></article>
</div></section>'''

def concept_pages(catalog):
    path = ROOT / 'concepts.json'
    if not path.exists():
        return {}
    concepts = load(path)
    output = {}
    cards = []
    for concept in concepts:
        slug = safe_slug(concept['slug'])
        route = f'/robot/concepts/{slug}/'
        cards.append(f'<article class="concept-card"><h3><a href="{route}">{esc(concept["title"])}</a></h3><p>{esc(concept["summary"])}</p><a href="{route}">Work through an example ↗</a></article>')
        papers = []
        for paper_slug in concept['papers']:
            if paper_slug not in catalog:
                raise ValueError(f'Unknown concept paper: {paper_slug}')
            paper = catalog[paper_slug]
            papers.append(f'<li><a href="/robot/papers/{paper_slug}/">{esc(paper.get("short") or paper["title"])}</a> — {esc(paper["summary"])}</li>')
        inputs = []
        for field in concept['interaction']['inputs']:
            identity = safe_slug(field['id'])
            inputs.append(f'<label for="concept-{identity}">{esc(field["label"])} <output id="read-{identity}" for="concept-{identity}">{esc(field["value"])} {esc(field["unit"])}</output><input type="range" id="concept-{identity}" data-variable="{identity}" min="{esc(field["min"])}" max="{esc(field["max"])}" step="{esc(field["step"])}" value="{esc(field["value"])}" disabled></label>')
        data = json.dumps(concept['interaction'], ensure_ascii=False).replace('<', r'\u003c')
        sources = ''.join(f'<li><a href="{esc(source["url"])}">{esc(source["label"])}</a></li>' for source in concept['sources'])
        body = f'''<article class="imported concept-lesson"><header class="lesson-header"><p class="eyebrow">Foundations for robot learning</p><h1>{esc(concept['title'])}</h1><p class="lede">{esc(concept['summary'])}</p></header>
<section id="intuition"><h2>Start with a physical task</h2><p>{esc(concept['explanation'])}</p><p class="concept-equation"><code>{esc(concept['equation'])}</code></p><p>{esc(concept['example'])}</p></section>
<section id="experiment" class="interactive concept-experiment"><p class="eyebrow">Illustrative calculation</p><h2>Change one variable</h2><div class="concept-controls">{''.join(inputs)}</div><svg id="concept-diagram" role="img" aria-label="Illustrative geometry for this calculation"></svg><div id="concept-result" role="status" aria-live="polite"></div><p>{esc(concept.get('prediction', 'Predict which quantity will change, then move a control and check the calculation.'))}</p><noscript><p>The worked example above supplies the calculation. Enable JavaScript to vary the inputs.</p></noscript><script id="concept-data" type="application/json">{data}</script></section>
<section id="assumptions"><h2>Check the assumption</h2><p>{esc(concept['pitfall'])}</p></section>
<section id="try"><h2>A small test to run</h2><p>{esc(concept['test'])}</p></section>
<section id="papers"><h2>Read it in a paper</h2><ul>{''.join(papers)}</ul></section><section id="sources"><h2>Source material</h2><ul>{sources}</ul></section></article>'''
        scripts = '<link rel="stylesheet" href="/robot/owner/reading.css"><link rel="stylesheet" href="/robot/assets/concepts.css"><script src="/robot/assets/concepts.js?v=20261213" defer></script><script src="/robot/assets/reader.js?v=20261213" defer></script>'
        output[ROOT/'concepts'/slug/'index.html'] = shell(concept['title'], route, body, scripts)
    index = '<div class="mastline"><p class="stamp">The concept notebook</p><span class="stamp">'+str(len(cards))+' worked foundations</span></div><section class="sectionline"><h1>Understand what the method assumes.</h1><p class="lede">Start with a physical task, work through the units, and change a variable before opening the paper.</p></section><div class="concept-grid">'+''.join(cards)+'</div>'
    output[ROOT/'concepts'/'index.html'] = shell('Robotics concepts', '/robot/concepts/', index)
    return output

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
    home=brief(editions[-1],catalog,True)+research_focus()+library(catalog,editions)
    output[ROOT/'index.html']=shell("Daily robotics research","/robot/",home,'<script defer src="/robot/assets/library.js?v=20261213"></script>')
    output.update(concept_pages(catalog))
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
