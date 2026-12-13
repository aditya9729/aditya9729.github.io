"""Accessible, escaped static HTML for Context. No third-party runtime required."""
from __future__ import annotations

import html
import json
import math
import re
from datetime import datetime
from pathlib import Path
from string import Template
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
ORIGIN = "https://aditya9729.github.io"
REPO = "https://github.com/aditya9729/aditya9729.github.io"
REGIONS = {"world": "World", "us": "U.S.", "india": "India"}


def e(value):
    return html.escape(str(value), quote=True)


def js_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def pretty_date(value):
    return datetime.strptime(value, "%Y-%m-%d").strftime("%A, %B %d, %Y").replace(" 0", " ")


def pretty_time(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(ZoneInfo("America/New_York"))
    return dt.strftime("%I:%M %p %Z").lstrip("0")


def word_count(story):
    return sum(len(p.split()) for s in story["sections"] for p in s["paragraphs"])


def source_links(story, ids):
    sources = {s["id"]: s for s in story["sources"]}
    return " ".join(f'<a class="source-ref" href="{e(sources[i]["url"])}" target="_blank" rel="noopener noreferrer">{e(sources[i]["publisher"])}</a>' for i in ids if i in sources)


def article_url(edition, story):
    return f'/news/editions/{edition["date"]}/#story-{story["id"]}'


def story_card(story, edition, compact=False):
    sid = e(story["id"])
    return f'''<article class="story-card{' story-card-compact' if compact else ''}" data-card-story="{sid}" data-card-region="{e(story['region'])}" data-topic="{e(story['topic'])}">
      <div class="story-kicker"><span>{REGIONS[story['region']]}</span><span>{e(story['topic'])}</span></div>
      <h3 class="story-title"><a href="#story-{sid}">{e(story['headline'])}</a></h3>
      <p class="story-summary">{e(story['summary'])}</p>
      <div class="story-meta"><span>{max(1, math.ceil(word_count(story)/220))} min read</span><span>{len(story['sources'])} source{'s' if len(story['sources']) != 1 else ''}</span><span data-card-status="{sid}"></span></div>
      <div class="story-card-actions"><a class="text-link" href="#story-{sid}">Read with context</a><button class="button-text js-only" data-action="save-story" data-id="{sid}" aria-pressed="false">Save story</button></div>
    </article>'''


def globe_art():
    return '''<div class="lead-art" aria-hidden="true"><svg viewBox="0 0 520 320" fill="none" xmlns="http://www.w3.org/2000/svg"><rect width="520" height="320" rx="12" fill="#e9f0f0"/><circle cx="262" cy="166" r="121" fill="#f7f8fa" stroke="#8da9a5" stroke-width="1.2"/><ellipse cx="262" cy="166" rx="69" ry="121" stroke="#aec5bf"/><ellipse cx="262" cy="166" rx="25" ry="121" stroke="#aec5bf"/><ellipse cx="262" cy="166" rx="121" ry="40" stroke="#aec5bf"/><ellipse cx="262" cy="166" rx="121" ry="85" stroke="#aec5bf"/><path d="M141 166h242M262 45v242" stroke="#aec5bf"/><path d="M112 218Q250 85 426 137" stroke="#b85c35" stroke-width="2" stroke-dasharray="4 7"/><path d="M104 92Q260 236 429 206" stroke="#007f76" stroke-width="2"/><circle cx="172" cy="145" r="8" fill="#007f76"/><circle cx="306" cy="119" r="8" fill="#b85c35"/><circle cx="352" cy="189" r="8" fill="#007f76"/><rect x="46" y="58" width="91" height="35" rx="5" fill="#fff"/><text x="62" y="81" font-family="system-ui,sans-serif" font-size="14" fill="#152a32">WORLD</text><rect x="379" y="88" width="76" height="35" rx="5" fill="#fff"/><text x="395" y="111" font-family="system-ui,sans-serif" font-size="14" fill="#152a32">U.S.</text><rect x="379" y="223" width="76" height="35" rx="5" fill="#fff"/><text x="391" y="246" font-family="system-ui,sans-serif" font-size="14" fill="#152a32">INDIA</text><text x="34" y="291" font-family="Georgia,serif" font-size="18" font-style="italic" fill="#475c62">Three perspectives. A more complete picture.</text></svg></div>'''


def render_home(edition):
    stories = edition["stories"]
    leads = [next((s for s in stories if s["region"] == r and s.get("lead")), next((s for s in stories if s["region"] == r), None)) for r in REGIONS]
    leads = [s for s in leads if s]
    total_words = sum(word_count(s) for s in stories)
    questions = sum(len(s.get("questions", [])) for s in stories)
    route = "".join(f'<a class="route-item" href="#story-{e(s["id"])}"><span class="route-region">{REGIONS[s["region"]]}</span><strong>{e(s["headline"])}</strong><span>{e(s["topic"])}</span></a>' for s in leads)
    takeaways = "".join(f'<li>{e(t)}</li>' for t in edition["takeaways"])
    cards = "".join(story_card(s, edition) for s in leads)
    support = [s for s in stories if s not in leads]
    updates = "".join(story_card(s, edition, True) for s in support)
    coverage = f'<p class="status-note">{e(edition["coverage_note"])}</p>' if edition.get("coverage_note") else ""
    launch = "Launch edition" if edition.get("edition_kind") == "launch" else "Morning edition" if edition.get("edition_kind") == "morning" else "Updated edition"
    return f'''<section id="today" data-view="today" aria-labelledby="today-title">
    <div class="edition-meta"><span><time datetime="{e(edition['date'])}">{pretty_date(edition['date'])}</time></span><span>{launch} · Published {pretty_time(edition['published_at'])}</span><span>Free to read. Made to understand.</span></div>
    <p id="edition-freshness" class="status-note" hidden></p>{coverage}
    <div class="hero-grid"><div class="hero-main"><p class="eyebrow">YOUR DAILY PERSPECTIVE</p><h1 id="today-title">A little context.<br>A clearer world.</h1><p class="hero-description">The important stories from the world, the U.S. and India—with the context to understand them, and a few ideas worth remembering.</p><div class="hero-statline"><span>{len(stories)} stories</span><span>3 regions</span><span>{questions} optional questions</span></div>
    <div class="depth-control js-only"><label id="depth-label">Choose your depth</label><div class="depth-switch" role="group" aria-labelledby="depth-label"><button data-action="set-depth" data-depth="overview" aria-pressed="false">Overview</button><button data-action="set-depth" data-depth="guided" aria-pressed="true">Guided edition</button><button data-action="set-depth" data-depth="full" aria-pressed="false">Full edition</button></div><p id="depth-description">A lead from each region, the rest in brief, and optional recall. About {max(8,math.ceil(total_words/340))}–{max(12,math.ceil(total_words/220))} minutes.</p></div>
    <div class="hero-actions"><a href="#story-{e(stories[0]['id'])}" class="button" data-action="start-edition">Start my edition</a><a href="#edition-stories" class="button-text" data-action="browse-stories">Browse all stories</a></div><div class="reading-progress js-only"><p id="reading-progress-label">Your place is saved as you read.</p><div class="progress-track" role="progressbar" aria-label="Stories marked finished" aria-valuemin="0" aria-valuemax="{len(stories)}" aria-valuenow="0"><span id="reading-progress-fill"></span></div></div></div>
    <aside class="route-panel"><p class="eyebrow">YOUR ROUTE TODAY</p>{route}<div class="review-nudge js-only"><span class="small-label">A LITTLE RECALL GOES A LONG WAY</span><h3>Bring yesterday back.</h3><p id="review-nudge-text">Save an idea today. Give it another thought tomorrow.</p><a href="#review" class="button-secondary">Quick recall</a></div></aside></div>
    <section class="orientation"><div><p class="eyebrow">BEFORE YOU DIVE IN</p><h2>{e(edition['title'])}</h2><p>{e(edition['intro'])}</p></div><ol class="takeaway-list">{takeaways}</ol></section>
    <section id="edition-stories"><div class="section-heading"><div><p class="eyebrow">THE STORIES THAT MATTER</p><h2>Start with the big picture.</h2></div><span class="section-note">One lead from each region</span></div><div class="region-grid">{cards}</div>
    <div class="section-heading"><h2>The rest of the day.</h2><span class="section-note">Every story has a deeper explanation</span></div><div class="updates-grid">{updates}</div></section>
    <section class="watch-section"><div class="section-heading"><div><p class="eyebrow">LOOKING AHEAD</p><h2>What to watch next.</h2></div></div><div class="watch-grid">{''.join(f'<article><h3>{e(w["title"])}</h3><p>{e(w["detail"])}</p></article>' for w in edition.get('watch',[]))}</div></section>
    <p class="edition-method">Reporting checked through <time datetime="{e(edition['cutoff_at'])}">{pretty_time(edition['cutoff_at'])}</time> on {pretty_date(edition['date'])}. Earlier events are dated in each story. <a href="#about">How this edition is made</a>.</p>
    </section>'''


def render_explainer(story):
    x = story.get("explainer")
    if not x:
        return ""
    sid = e(story["id"])
    is_timeline = x["type"] == "timeline"
    buttons = "".join(f'<button id="tab-{sid}-{i}" type="button" data-action="explainer-tab" data-panel="panel-{sid}-{i}" role="tab" aria-controls="panel-{sid}-{i}" aria-selected="{str(i==0).lower()}" tabindex="{0 if i==0 else -1}">{e(item["label"])}</button>' for i, item in enumerate(x["items"]))
    panels = "".join(f'<div id="panel-{sid}-{i}" class="explainer-panel" role="tabpanel" aria-labelledby="tab-{sid}-{i}" tabindex="0"><h4>{e(item["title"])}</h4><p>{e(item["body"])}</p></div>' for i,item in enumerate(x["items"]))
    return f'<section class="explainer" data-explainer="{sid}"><p class="eyebrow">{"FOLLOW THE TIMELINE" if is_timeline else "EXPLORE THE MECHANISM"}</p><h3>{e(x["title"])}</h3><p>{e(x.get("intro",""))}</p><div class="explainer-tabs js-only" role="tablist" aria-label="{e(x["title"])}">{buttons}</div>{panels}</section>'


def render_quiz(story):
    parts = []
    for q in story.get("questions", []):
        qid = e(q["id"])
        sid = e(story["id"])
        options = "".join(f'<button type="button" class="quiz-option" data-action="answer" data-answer="{i}"><span class="option-letter">{chr(65+i)}</span><span>{e(t)}</span></button>' for i,t in enumerate(q["options"]))
        parts.append(f'''<section class="quiz js-only" data-question-id="{qid}" data-quiz-story="{sid}" aria-labelledby="question-{qid}"><div class="quiz-heading"><span class="eyebrow">CHECK YOUR UNDERSTANDING · OPTIONAL</span><button class="button-text" data-action="skip-quiz">Skip</button></div><h3 id="question-{qid}">{e(q['prompt'])}</h3><div class="quiz-options" role="group" aria-labelledby="question-{qid}">{options}</div><button class="button-text unsure-button" data-action="answer" data-answer="unsure">I'm not sure—explain it</button><div class="quiz-feedback" tabindex="-1" aria-live="polite" hidden></div><div class="quiz-followup" hidden><a href="#story-{sid}--{e(q['section_id'])}" class="button-secondary">Back to the explanation</a>{f'<button class="button-text" data-action="save-concept" data-question="{qid}" data-story="{sid}">Remember this concept</button>' if q.get('durable') else ''}</div></section>''')
    return "".join(parts)


def render_story(story, edition, index):
    sid = e(story["id"])
    navigation = "".join(f'<a href="#story-{sid}--{e(s["id"])}">{e(s["title"])}</a>' for s in story["sections"])
    sections = []
    for i, section in enumerate(story["sections"]):
        sections.append(f'<section class="article-section" id="story-{sid}--{e(section["id"])}"><h2>{e(section["title"])}</h2>{"".join(f"<p>{e(p)}</p>" for p in section["paragraphs"])}<div class="section-sources">{source_links(story,section["source_ids"])}</div></section>')
        if i == min(2, len(story["sections"])-1):
            sections.append(render_explainer(story))
    sources = "".join(f'<li id="source-{sid}-{e(s["id"])}"><a href="{e(s["url"])}" target="_blank" rel="noopener noreferrer">{e(s["title"])}</a><span>{e(s["publisher"])} · Published {e(s["published_at"][:10])}</span></li>' for s in story["sources"])
    terms = "".join(f'<details><summary>{e(t["term"])}</summary><p>{e(t["definition"])}</p></details>' for t in story.get("terms", []))
    uncertainty = next((s for s in story["sections"] if "uncertain" in s["id"]), None)
    uncertain_text = uncertainty["paragraphs"][0] if uncertainty else "Follow the sources and distinguish confirmed developments from possible outcomes."
    next_story = edition["stories"][index+1] if index+1<len(edition["stories"]) else None
    next_link = f'<a class="button-secondary" href="#story-{e(next_story["id"])}" data-action="next-story">Next story</a>' if next_story else '<a class="button-secondary" href="#finish" data-action="next-story">Continue this route</a>'
    corrections = "".join(f'<p class="status-note">Updated {e(c["at"][:10])}: {e(c["note"])}</p>' for c in edition.get("corrections", []) if c["story_id"] == story["id"])
    return f'''<article id="story-{sid}" class="story-view" data-view="story" data-story-id="{sid}" data-region="{e(story['region'])}" aria-labelledby="headline-{sid}">
    <div class="story-topline"><a href="#today" class="text-link">Back to edition</a><span>Story {index+1} of {len(edition['stories'])} · {pretty_date(edition['date'])}</span><span data-story-progress="{sid}"></span></div>
    <div class="article-layout"><nav class="article-rail" aria-label="In this story"><p class="eyebrow">IN THIS STORY</p>{navigation}<a href="#story-{sid}--sources">Sources</a><div class="reading-controls js-only"><span>Reading size</span><button data-action="font-size" data-size="normal" aria-label="Standard reading text" aria-pressed="true">A</button><button data-action="font-size" data-size="large" aria-label="Larger reading text" aria-pressed="false">A+</button></div></nav>
    <div class="article-main"><header class="story-header"><div class="story-kicker"><span>{REGIONS[story['region']]}</span><span>{e(story['topic'])}</span></div><h1 id="headline-{sid}" tabindex="-1">{e(story['headline'])}</h1><p class="story-dek">{e(story['dek'])}</p><div class="story-meta"><span>Event: {e(story['event_date'])}</span><span>{max(1,math.ceil(word_count(story)/220))} min read</span><span>Version {story['version']}</span></div><div class="article-actions js-only"><button class="button-text" data-action="save-story" data-id="{sid}" aria-pressed="false">Save story</button><button class="button-text" data-action="share-story" data-id="{sid}">Share story</button></div>{corrections}</header>
    <div class="story-summary-box"><span class="eyebrow">THE ESSENTIAL DEVELOPMENT</span><p>{e(story['summary'])}</p></div><p class="mode-note js-only" data-mode-note></p>
    <div class="story-body">{''.join(sections)}</div>{render_quiz(story)}
    <section class="article-section" id="story-{sid}--sources"><h2>Follow the sources.</h2><p class="source-note">Read the original reporting and documents. Links may lead to publishers with their own access policies.</p><ol class="source-list">{sources}</ol></section>
    <div class="story-end js-only"><p>Finished with this story?</p><button class="button" data-action="finish-story" data-id="{sid}">Mark read &amp; continue</button>{next_link}</div>
    </div><aside class="article-context"><div class="context-block"><p class="eyebrow">WHAT CHANGED</p><p>{e(story['change'])}</p></div><div class="context-block context-uncertain"><p class="eyebrow">KEEP IN MIND</p><p>{e(uncertain_text)}</p></div>{f'<div class="glossary"><h3>A few useful terms</h3>{terms}</div>' if terms else ''}<div class="context-block"><p class="small-label">READING THIS LATER?</p><p>This account reflects the sources available at the edition's cutoff. <a href="/news/">Check the latest edition</a>.</p></div></aside></div></article>'''


def support_panel():
    return f'''<aside class="support-panel"><div><p class="eyebrow">FREE TO READ. WORTH SHARING.</p><h3>Did a little context help?</h3><p>A star helps other people discover the project. You can also share an edition or contribute an improvement.</p></div><div class="support-actions"><a class="button" href="{REPO}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">☆</span> Star on GitHub</a><button class="button-secondary js-only" data-action="share-edition">Share this edition</button><a class="button-text" href="{REPO}/tree/main/news">Explore the source</a></div></aside>'''


def about_view():
    return f'''<section id="about" data-view="about" class="about-view" aria-labelledby="about-title"><div class="view-header"><p class="eyebrow">THE IDEA BEHIND CONTEXT</p><h1 id="about-title" tabindex="-1">Understanding is worth<br>a little time.</h1><p>A free daily news edition with depth, sources, and a few ideas worth remembering. Built by Aditya Gudal.</p></div><div class="about-grid"><section><h2>Read at your pace.</h2><p>Every edition brings together World, U.S. and India news. Overview gives you orientation, Guided edition takes you through the leads, and Full edition opens the detailed reporting. Questions and review are optional. Nothing is locked behind a score, a login or a GitHub star.</p><h2>Follow the evidence.</h2><p>This is an AI-assisted synthesis of public reporting and primary documents. Each story identifies its sources and event date. Facts, attributed claims, analysis and uncertain outcomes should remain distinguishable. The edition records when its reporting was checked. Always consult the original source for decisions that depend on an exact detail.</p><h2>Learn something that lasts.</h2><p>Understanding checks explain the reasoning behind an answer. Saved concepts can be revisited after a day and then a week. These are simple starting intervals, not a claim of a scientifically optimal learning schedule. A correct answer is not a mastery certificate.</p></section><section><h2>Corrections belong in the record.</h2><p>A material correction increments the story version and leaves a change note. Review cards tied to an older version are withdrawn from the queue when the new edition index is loaded. History is preserved.</p><p><a href="{REPO}/issues/new?title=Context%3A%20report%20a%20correction" target="_blank" rel="noopener noreferrer">Report a correction</a> with the edition, story, claim and a supporting source.</p><h2>Your place stays here.</h2><p>Reading position, saved stories, question attempts and review cards are stored in this browser. They are not sent to a Context account or analytics server, and they do not automatically sync across devices. Clearing browser data clears this progress. GitHub and linked publishers have their own hosting and privacy policies.</p><div class="toolbar js-only"><button class="button-secondary" data-action="export-progress">Export my reading data</button><button class="button-text" data-action="reset-progress">Clear my reading data</button></div><h2>Build it with us.</h2><p>The public source, edition format and contribution guide live in the <a href="{REPO}/tree/main/news">news project folder</a>. Contributions can improve accessibility, source coverage, explainers and tests. Stars currently belong to the hosting repository.</p></section></div>{support_panel()}</section>'''


def utility_views(edition, archive):
    regions = ''.join(f'<button class="button-secondary" data-action="filter-region" data-region="{r}" aria-pressed="false">{name}</button>' for r,name in REGIONS.items())
    topics_cards = ''.join(story_card(s,edition, True) for s in edition["stories"])
    return f'''<section id="topics" data-view="topics" aria-labelledby="topics-title"><div class="view-header"><p class="eyebrow">FIND YOUR THREAD</p><h1 id="topics-title" tabindex="-1">Explore the edition.</h1><p>Browse by region or search the headlines and explanations.</p></div><div class="toolbar js-only"><label class="search-label" for="story-search">Search this edition<input class="search-input" id="story-search" type="search" placeholder="A topic, place, or question" autocomplete="off"></label><div class="filter-group" role="group" aria-label="Region"><button class="button-secondary is-active" data-action="filter-region" data-region="all" aria-pressed="true">All regions</button>{regions}</div></div><p id="search-results-label" class="small-label" aria-live="polite">{len(edition['stories'])} stories</p><div class="updates-grid" id="topic-results">{topics_cards}</div><p class="empty-state" id="search-empty" hidden>No matching stories in this edition. Try a broader term or <a href="/news/archive/">browse earlier editions</a>.</p></section>
    <section id="review" data-view="review" aria-labelledby="review-title"><div class="view-header"><p class="eyebrow">BRING AN IDEA BACK</p><h1 id="review-title" tabindex="-1">A little recall.<br>A longer memory.</h1><p>A few saved concepts, at your pace. Think of your answer before revealing the explanation.</p></div><div id="review-content"><p class="empty-state">Your saved concepts appear here when JavaScript is enabled. Start with an optional understanding check and select “Remember this concept.”</p></div></section>
    <section id="saved" data-view="saved" aria-labelledby="saved-title"><div class="view-header"><p class="eyebrow">KEEP A THREAD</p><h1 id="saved-title" tabindex="-1">For another moment.</h1><p>Your saved stories and concepts, on this device.</p></div><div id="saved-content"><p class="empty-state">Enable JavaScript to save stories and concepts on this device.</p></div></section>
    <section id="finish" data-view="finish" aria-labelledby="finish-title"><div class="completion"><p class="eyebrow">TODAY, WITH A LITTLE MORE CONTEXT</p><h1 id="finish-title" tabindex="-1">A good place<br>to pause.</h1><p id="completion-summary">You've reached the end of this edition. You can return to any story whenever you like.</p><div class="completion-regions" id="completion-regions"></div><p id="completion-recall"></p><div class="hero-actions"><a class="button" href="#review">Review saved concepts</a><a class="button-secondary" href="#today" data-action="open-full">Open the full edition</a></div><p class="small-label">Morning briefing scheduled for 7:00 AM Eastern. Publication times are shown on each edition.</p></div>{support_panel()}</section>
    {about_view()}'''


def archive_body(archive):
    entries = ''.join(f'<article class="archive-entry" data-archive-entry><div><time datetime="{e(x["date"])}">{pretty_date(x["date"])}</time><span>{x["story_count"]} stories</span></div><h2><a href="{e(x["url"])}">{e(x["title"])}</a></h2><p>{e(x["intro"])}</p><a class="text-link" href="{e(x["url"])}">Read this edition</a></article>' for x in sorted(archive,key=lambda a:a['date'],reverse=True))
    return f'<section id="archive" data-view="archive" aria-labelledby="archive-title"><div class="view-header"><p class="eyebrow">THE RECORD, IN CONTEXT</p><h1 id="archive-title" tabindex="-1">Every edition.<br>Always a way back.</h1><p>Dated reporting, complete explanations, and the sources behind them.</p></div><label class="search-label js-only" for="archive-search">Find an edition<input id="archive-search" class="search-input" type="search" placeholder="Search by topic or date"></label><div class="archive-list">{entries}</div><p id="archive-empty" class="empty-state" hidden>No editions match that search.</p></section>'


def wrap(body, edition, archive, title, description, canonical, kind):
    template = Template((ROOT / "templates/edition.html").read_text(encoding="utf-8"))
    output = template.substitute(title=e(title),description=e(description),canonical=e(canonical),body=body,edition_json=js_json(edition),archive_json=js_json(archive),page_kind=kind)
    if kind == "archive":
        for anchor in ("today", "topics", "review", "saved", "finish"):
            output = output.replace(f'href="#{anchor}"', f'href="/news/#{anchor}"')
    return output


def render_edition(edition, archive, latest=False):
    body = render_home(edition) + ''.join(render_story(s,edition,i) for i,s in enumerate(edition['stories'])) + utility_views(edition,archive)
    return wrap(body,edition,archive,f"Context — {edition['title']} · {edition['date']}",edition['intro'],ORIGIN+("/news/" if latest else f"/news/editions/{edition['date']}/"),"edition")


def render_archive(archive):
    return wrap(archive_body(archive)+about_view(),None,archive,"Context — Edition archive","Explore earlier World, U.S. and India editions, with context, sources and optional recall.",ORIGIN+"/news/archive/","archive")
