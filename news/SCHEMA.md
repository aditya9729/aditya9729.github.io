# Context edition contract (version 1)

An edition is a UTF-8 JSON object. The publisher validates it before rendering or replacing the latest edition. Text is plain text; HTML is escaped at render time. IDs are lowercase kebab-case. All source URLs use HTTPS. Public reporting only.

## Edition

`schema_version: 1`, `date: YYYY-MM-DD` (America/New_York), `title`, `intro`, `cutoff_at` and `published_at` (ISO-8601 timestamps with timezone), `timezone: America/New_York`, `edition_kind: morning | launch | update`, `takeaways: string[]`, `stories: Story[]`, `watch: {title, detail}[]`, `corrections: {story_id, version, note, at}[]`.

Aim for 9–12 verified stories with World, U.S., India coverage. A smaller edition needs an explicit `coverage_note`. Earlier events must be labeled as background; a publication date alone does not make an event new. A launch edition published after the morning must say so. Never invent current news or sources to fill a quota.

## Story

Required: `id`, `version` (positive integer), `region` (world | us | india), `topic`, `headline`, `dek`, `summary` (one clear paragraph), `event_date` (YYYY-MM-DD), `change` (what changed since prior coverage or the important new development), `sections: {id, title, paragraphs: string[], source_ids: string[]}[]`, `sources: {id, publisher, title, url, published_at}[]`.

Useful sections: what-changed, context, mechanism, impact, uncertainty, next. Each section must have source_ids supporting the factual statements; interpretation is identified in the text. Use varied credible sources, including primary documents when available, and write original synthesis respecting source word limits. Source published_at may be an ISO timestamp or YYYY-MM-DD if only a date is verifiable.

Optional: `lead: boolean` (one per region), `related_ids: string[]`, `terms: {term, definition}[]`, `explainer: {type: tabs | timeline, title, intro, items: {label, title, body}[]}`, `questions: Question[]`.

### Ten key points

Every story in a newly submitted draft must also include `key_points`, a list of **exactly 10** objects. Each object has exactly these fields:

```json
{
  "title": "A concise, distinct point heading",
  "text": "A descriptive explanation supported by the cited sources.",
  "source_ids": ["original-source-id"]
}
```

`title` is nonempty plain text up to 160 characters. `text` is nonempty plain text up to 1,600 characters. `source_ids` is a nonempty list of distinct IDs from that story's `sources`. A point may cite several sources; a source may support several points. Render these fields as text, escaping HTML characters.

The ten points should explain distinct aspects of the article without adding unsupported claims or filler. Titles and point bodies must each be unique within the story after Unicode NFKC normalization, case folding and whitespace collapsing. Keep facts, attributed claims, interpretation and uncertainty distinguishable. Existing `summary` and full `sections` remain part of the story.

`schema_version` remains 1. Previously published editions and immutable historical snapshots that lack `key_points` remain readable and valid during archival rebuilds. If the field is present, it must meet the complete ten-point contract. Both the `validate` command and `build --edition` require the field on **every** submitted story, including a revised older edition.

Adding or changing key points is an editorial change: increment the affected story's version, update its question versions, append an explicit correction/change note, and use the actual revision publication time. Preserve the previous JSON snapshot. Adding a summary of existing reporting does not by itself justify advancing `cutoff_at`.

## Question

`id`, `version` (matching story version), `prompt`, `options: string[]`, `answer` (zero-based integer), `explanation`, `option_explanations: string[]` (same length as options), `section_id` (actual story section), `source_ids: string[]`, `concept: {id, title, question, answer}`, `durable: boolean`.

Use 4–6 optional questions per edition, covering understanding and conditional implications. Never score political preferences as fact. Questions must match their story version. Save only durable concepts for review. Revisions must retire the affected prior questions. Review history does not imply mastery.

## Runtime hooks and layout contract

The renderer template uses Python string.Template with $title, $description, $canonical, $body, $edition_json, $archive_json, $page_kind (edition or archive). Literal dollar signs in the template must be escaped as $$.

Publisher invokes render.py: `render_edition(edition, archive, latest=False) -> str`, `render_archive(archive) -> str`. Archive is a list of {date,title,intro,published_at,story_count,regions,url,story_versions}. The story_versions object maps each story ID to its current version so saved cards from revised editions can be retired. Canonical /news/ for latest; dated pages /news/editions/YYYY-MM-DD/. Entry HTML is complete and readable without JavaScript.

CSS classes: .site-shell .personal-bar .brand .brand-note .masthead .primary-nav .edition-meta .eyebrow .page-hero .hero-grid .hero-main .route-panel .depth-switch .button .button-secondary .button-text .overview-lead .lead-art .section-heading .region-grid .story-card .story-kicker .story-title .story-dek .story-meta .story-summary .story-body .article-layout .article-rail .article-main .article-context .article-section .source-list .source-ref .explainer .explainer-tabs .explainer-panel .glossary .quiz .quiz-options .quiz-option .quiz-feedback .concept-card .progress-track .completion .support-panel .site-footer .mobile-nav .toast .empty-state .toolbar .search-input .archive-list .archive-entry .review-card .view-header .saved-list .status-note .sr-only .skip-link.

App uses data-action buttons, [data-view] sections, [data-story-id] articles, [data-region] filters, [data-depth] mode buttons, [data-question-id] quiz containers. Hidden state uses the HTML hidden attribute. Default server HTML shows overview and every full article. JS enables navigation, mode selection, saved stories/concepts, per-device progress and review, source/term toggles. All anchors remain meaningful without JS. Focus-visible required. Browser storage must degrade gracefully. Public Star link goes to https://github.com/aditya9729/aditya9729.github.io ; source link goes to its /tree/main/news folder.
