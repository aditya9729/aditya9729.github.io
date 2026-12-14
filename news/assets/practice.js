/* Pure practice markup. The caller owns the current round, events and storage. */
import {questionKey} from './learning.js?v=2';

const REGIONS = {world:'World', us:'U.S.', india:'India'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[char]));
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const identifier = value => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

function httpsURL(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const text = value.trim();
  if (!/^https:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function citedSources(story, question) {
  const wanted = new Set(Array.isArray(question.source_ids) ? question.source_ids : []);
  const seen = new Set();
  return (Array.isArray(story.sources) ? story.sources : []).filter(source => {
    if (!source || !wanted.has(source.id) || seen.has(source.id)) return false;
    seen.add(source.id);
    return true;
  });
}

function sourceList(sources) {
  if (!sources.length) return '<p class="source-note">No source links are available for this question.</p>';
  return `<ul class="practice-sources">${sources.map(source => {
    const label = [source.publisher, source.title].filter(Boolean).join(' — ') || 'Original source';
    const url = httpsURL(source.url);
    return `<li>${url
      ? `<a class="source-ref" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`
      : `<span>${escape(label)}</span> <span class="source-note">Link unavailable</span>`}</li>`;
  }).join('')}</ul>`;
}

/** Return matching story/question revisions in edition order, without mutating them. */
export function practiceEntries(edition) {
  const entries = [];
  for (const story of Array.isArray(edition?.stories) ? edition.stories : []) {
    if (!story || !Number.isSafeInteger(story.version) || story.version < 1) continue;
    for (const question of Array.isArray(story.questions) ? story.questions : []) {
      if (question && question.version === story.version) {
        entries.push({story, question, key:questionKey(edition.date, story, question)});
      }
    }
  }
  return entries;
}

/** index is zero-based. answer is null or {choice: number | 'unsure'}. */
export function renderPracticeCard({entry, index=0, total=1, answer=null, conceptSaved=false}={}) {
  const story = entry?.story;
  const question = entry?.question;
  if (!story || !question || question.version !== story.version ||
      !Array.isArray(question.options) || !question.options.length ||
      !Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.options.length) return '';

  const size = Math.max(1, count(total));
  const position = Math.min(count(index), size - 1);
  const choice = answer?.choice;
  const selected = Number.isInteger(choice) && choice >= 0 && choice < question.options.length;
  const answered = selected || choice === 'unsure';
  const correct = selected && choice === question.answer;
  const sources = citedSources(story, question);
  const storyHref = identifier(story.id) ? `#story-${story.id}` : null;
  const explanationHref = storyHref && identifier(question.section_id) ? `${storyHref}--${question.section_id}` : null;
  const explanationLink = explanationHref
    ? `<a class="button-text" href="${escape(explanationHref)}">Read the explanation in context</a>` : '';

  const options = question.options.map((option, i) => {
    const isSelected = selected && choice === i;
    const isCorrect = answered && i === question.answer;
    const classes = ['quiz-option', isSelected && 'is-selected', isCorrect && 'is-correct', answered && isSelected && !isCorrect && 'is-incorrect'].filter(Boolean).join(' ');
    const state = isSelected && isCorrect ? 'Your choice · Correct answer' : isSelected ? 'Your choice' : isCorrect ? 'Correct answer' : '';
    return `<button type="button" class="${classes}" data-action="practice-answer" data-answer="${i}" aria-pressed="${isSelected}"${answered ? ' disabled' : ''}><span class="option-letter" aria-hidden="true">${String.fromCharCode(65+i)}</span><span class="option-text">${escape(option)}${state ? `<span class="practice-option-state">${state}</span>` : ''}</span></button>`;
  }).join('');

  let feedback = '';
  if (answered) {
    const optionExplanation = selected && Array.isArray(question.option_explanations) ? question.option_explanations[choice] : '';
    const chosenCopy = selected
      ? `<p class="practice-choice"><strong>Your choice:</strong> ${String.fromCharCode(65+choice)}. ${escape(question.options[choice])}</p>${optionExplanation ? `<p class="practice-choice-explanation">${escape(optionExplanation)}</p>` : ''}`
      : '<p class="practice-choice">You chose “I’m not sure.” Use the explanation, then retry if you want.</p>';
    const save = question.durable === true
      ? `<button type="button" class="button-text" data-action="practice-save-concept" aria-pressed="${Boolean(conceptSaved)}"${conceptSaved ? ' disabled' : ''}>${conceptSaved ? 'Saved for recall' : 'Save concept for recall'}</button>` : '';
    feedback = `<h3>${correct ? 'Your choice was correct.' : 'Answer and explanation'}</h3>
      <p class="practice-answer"><strong>Correct answer:</strong> ${String.fromCharCode(65+question.answer)}. ${escape(question.options[question.answer])}</p>
      <p class="practice-explanation">${escape(question.explanation)}</p>${chosenCopy}
      <div class="practice-actions"><button type="button" class="button-secondary" data-action="practice-retry">Retry question</button>${save}</div>`;
  }

  return `<section class="practice-card" aria-labelledby="practice-prompt" data-practice-key="${escape(entry.key)}">
    <header><p class="practice-progress">Question ${position+1} of ${size}</p>
      <div class="story-kicker"><span>${escape(REGIONS[story.region] || story.region)}</span><span>${escape(story.topic)}</span></div>
    </header>
    <h2 id="practice-prompt" tabindex="-1">${escape(question.prompt)}</h2>
    <p id="practice-instructions" class="small-label">Choose an answer, or move on without answering.</p>
    <div class="quiz-options" role="group" aria-labelledby="practice-prompt" aria-describedby="practice-instructions">${options}</div>
    <button type="button" class="button-text unsure-button" data-action="practice-answer" data-answer="unsure"${answered ? ' disabled' : ''}>I’m not sure — explain it</button>
    <div id="practice-feedback" class="quiz-feedback practice-feedback" role="status" aria-live="polite" tabindex="-1"${answered ? '' : ' hidden'}>${feedback}</div>
    <div class="practice-provenance">
      <p class="practice-story">From: ${storyHref ? `<a href="${escape(storyHref)}">${escape(story.headline)}</a>` : escape(story.headline)}</p>
      <p class="practice-source-label">Sources for this question</p>${sourceList(sources)}
    </div>
    <div class="practice-context-link">${explanationLink}</div>
    <nav class="practice-actions practice-navigation" aria-label="Practice questions"><button type="button" class="button-secondary" data-action="practice-prev"${position === 0 ? ' disabled' : ''}>Previous question</button><button type="button" class="button" data-action="practice-next">${position === size-1 ? 'Finish practice' : 'Next question'}</button></nav>
  </section>`;
}

/** Counts describe first choices in this round; retries must not replace them. */
export function renderPracticeSummary({answered=0, total=0, correct=0}={}) {
  const size = count(total);
  const responses = Math.min(count(answered), size);
  const firstCorrect = Math.min(count(correct), responses);
  return `<section class="practice-summary" aria-labelledby="practice-summary-title">
    <h2 id="practice-summary-title" tabindex="-1">${size ? 'Practice round complete' : 'No questions in this round'}</h2>
    <dl class="practice-summary-counts"><div><dt>Answered or marked unsure</dt><dd>${responses} of ${size}</dd></div><div><dt>Correct on first choice</dt><dd>${firstCorrect}</dd></div><div><dt>Unanswered</dt><dd>${size-responses}</dd></div></dl>
    <p>These counts describe your first choices in this round. Retrying a question does not change them. Revisit any explanation or save a concept for later recall.</p>
    <div class="practice-actions"><button type="button" class="button" data-action="practice-restart"${size ? '' : ' disabled'}>Practice again</button><a class="button-secondary" href="#today">Back to edition</a></div>
  </section>`;
}
