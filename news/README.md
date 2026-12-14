# Context

**Understand the day. Remember what matters.**

A free daily news reader for World, U.S. and India coverage, with substantial explanations, visible sources, optional understanding checks, and a small queue of concepts to revisit.

## Read it

**[Open Context](https://aditya9729.github.io/news/)** · [Edition archive](https://aditya9729.github.io/news/archive/) · [RSS](https://aditya9729.github.io/news/feed.xml)

If Context helps you make sense of the day, **[star the repository](https://github.com/aditya9729/aditya9729.github.io)** or share an edition. Reading, questions and review are free and never require a star or an account. Context currently lives in this personal-site repository, so stars apply to the repository as a whole.

## The experience

- **Start with the news.** Regional lead stories come first. Filter World, U.S. or India, or search the whole edition from Browse.
- **Get ten key points.** Each article opens with ten numbered, source-linked points covering the development, context, consequences and uncertainties. Read all ten directly, then jump to the full story or its sources.
- **Choose your depth.** Overview, a guided route through the major stories, or the full edition. Switch an individual story between its brief and full explanation; the reader remembers that choice when you return.
- **Understand the mechanism.** Timelines, useful terms, and explanations of how a development can affect people.
- **Follow the evidence.** Sources, event dates, publication cutoffs, uncertainty and corrections belong in the reading experience.
- **Practice immediately.** Practice opens an optional question from the current edition, one at a time. Every answer includes an explanation, source links and a route back to the relevant passage. Retry, move on, or save a useful concept. Round totals describe first choices, including unanswered questions.
- **Bring an idea back.** Saved review keeps durable concepts in a separate queue, ready to revisit after a day and then a week. You can also review a scheduled idea early. Missing a day creates no penalty.
- **Keep your place.** Resume your reading route and return to Browse, Practice or Saved after opening a story. Reading position, saved stories and review progress stay in your browser. Export or clear them from About; removed saves have a brief Undo option.

The interface distinguishes a story being opened, marked read, and recalled. It does not claim that scrolling or answering one question establishes mastery. Review cards tied to corrected story versions are withdrawn.

## Architecture

This is a static site: rendered HTML, CSS, ES modules and JSON, with a Python standard-library publisher. No frontend framework, client-side model API, reader login, database, or build dependency is required. The full article text and source links remain available without JavaScript; local interactions enhance that foundation.

```text
news/
  assets/                 reader styles, interactions, learning state, branding
  editions/YYYY-MM-DD/     versioned edition.json and generated index.html
  archive/                generated edition archive
  templates/              HTML shell
  render.py               escaped, accessible HTML renderer
  publish.py              validation, build and scoped publication bundle
  tests/                  publishing, learning-state and practice-rendering tests
  SCHEMA.md               edition data contract
  PUBLISHING.md           daily generation and publication procedure
```

The existing morning briefing performs public-source research and prepares each edition. GitHub Pages serves its validated output. The edition shows its actual publication time; the scheduled morning start is not a guarantee of instantaneous publication.

## Develop and test

Requires Python 3.11+ and a modern Node.js for the dependency-free learning tests. Readers need only a browser. From the repository root:

```bash
python3 news/publish.py build
python3 -m unittest discover -s news/tests -p 'test_*.py'
node --test news/tests/*.test.mjs
python3 -m http.server 8000
```

Open `http://localhost:8000/news/`. Serve the repository root because public paths begin with `/news/`. The publishing guide documents validation and the authenticated GitHub publication options.

## Help improve it

See [CONTRIBUTING.md](CONTRIBUTING.md). Useful contributions include source-backed corrections, clearer explanations, accessibility improvements, meaningful interaction tests, and coverage that adds a distinct perspective.

Context is AI-assisted reporting synthesis. It is not a newswire and does not reproduce publishers' articles. Original sources retain their own rights and access policies. Link to reporting, attribute claims, and write original synthesis. The source is public here; this folder does not change the licensing of the rest of the repository.

Made by [Aditya Gudal](https://aditya9729.github.io/notebook.html).
