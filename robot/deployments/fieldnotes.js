/* Fieldnotes interactions. Reporting is already rendered in the HTML. */
(() => {
  'use strict';
  const dataNode = document.getElementById('brief-data');
  if (!dataNode) return; // The archive is fully static.
  let brief;
  try { brief = JSON.parse(dataNode.textContent); } catch { return; }
  if (!brief || !Array.isArray(brief.entries)) return;
  const form = document.getElementById('brief-filters');
  const list = document.getElementById('entry-list');
  if (!form || !list) return;

  document.documentElement.classList.add('js');
  const cards = [...list.querySelectorAll('[data-entry]')];
  const search = document.getElementById('entry-search');
  const stageSelect = document.getElementById('stage-filter');
  const evidenceSelect = document.getElementById('evidence-filter');
  const environmentButtons = [...form.querySelectorAll('button[data-env]')];
  const viewButtons = [...form.querySelectorAll('button[data-view]')];
  const chartTargets = [...document.querySelectorAll('[data-chart-env]')];
  const countOutput = document.getElementById('entry-result-count');
  const empty = document.getElementById('empty-results');
  const chartNumber = document.getElementById('sunburst-number');
  const chartCaption = document.getElementById('sunburst-caption');
  const validEnvironments = new Set(['all', 'homes', 'hotels', 'grocery', 'manufacturing', 'logistics', 'packaging', 'general']);
  const validStages = new Set(['all', 'deployed', 'pilot', 'announced', 'demo', 'completed', 'research']);
  const validEvidence = new Set(['all', 'vendor', 'customer', 'independent', 'paper']);
  const params = new URLSearchParams(window.location.search);
  const state = {
    environment: validEnvironments.has(params.get('environment')) ? params.get('environment') : 'all',
    stage: validStages.has(params.get('stage')) ? params.get('stage') : 'all',
    evidence: validEvidence.has(params.get('evidence')) ? params.get('evidence') : 'all',
    query: (params.get('q') || '').slice(0, 200),
    view: params.get('view') === 'cards' ? 'cards' : 'list',
  };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const comparisonRows = [...document.querySelectorAll('[data-comparison-entry]')];
  const evidenceCells = [...document.querySelectorAll('[data-evidence-stage][data-evidence-source]')];
  const envLabels = {all:'All sectors', homes:'Homes', hotels:'Hotels', grocery:'Grocery', manufacturing:'Manufacturing', logistics:'Logistics', packaging:'Packaging', general:'Cross-sector'};
  const stageLabels = Object.fromEntries([...stageSelect.options].map(o=>[o.value,o.textContent]));
  const evidenceLabels = Object.fromEntries([...evidenceSelect.options].map(o=>[o.value,o.textContent]));

  function setReadingMode() {
    list.dataset.view = state.view;
    for (const card of cards) {
      const detail = card.querySelector('.entry-detail');
      if (detail) detail.open = state.view === 'list';
    }
  }

  function updateEvidenceMap(baseCards) {
    const counts = new Map();
    for (const card of baseCards) {
      const key = `${card.dataset.stage}/${card.dataset.evidence}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    for (const cell of evidenceCells) {
      const stage = cell.dataset.evidenceStage, source = cell.dataset.evidenceSource;
      const count = counts.get(`${stage}/${source}`) || 0;
      cell.querySelector('[data-evidence-count]').textContent = String(count);
      cell.dataset.evidenceTotal = String(count);
      cell.disabled = count === 0;
      cell.classList.toggle('is-empty', count === 0);
      cell.setAttribute('aria-pressed', String(state.stage === stage && state.evidence === source));
      cell.setAttribute('aria-label', `${stageLabels[stage]}; ${evidenceLabels[source]}; ${count} ${count===1?'entry':'entries'}. ${count?'Filter these fieldnotes.':'No entries in this category.'}`);
      const dots = cell.querySelector('.vs-evidence-dots');
      if (dots) {
        dots.replaceChildren(...Array.from({length:Math.min(count,12)},()=>document.createElement('i')));
        if (count > 12) {const plus=document.createElement('span');plus.className='vs-dot-plus';plus.textContent='+';dots.append(plus);}
      }
    }
    for (const output of document.querySelectorAll('[data-evidence-source-total], [data-evidence-stage-total]')) {
      const source = output.dataset.evidenceSourceTotal, stage = output.dataset.evidenceStageTotal;
      const count = baseCards.filter(card=>source ? card.dataset.evidence===source : card.dataset.stage===stage).length;
      output.textContent=String(count);
      if(output.parentElement.lastChild?.nodeType===Node.TEXT_NODE) output.parentElement.lastChild.textContent=count===1?' entry':' entries';
    }
    for (const row of document.querySelectorAll('[data-evidence-map-row]')) row.classList.toggle('vs-no-entries-row', !baseCards.some(card=>card.dataset.stage===row.dataset.evidenceMapRow));
    const scope=document.getElementById('evidence-map-scope');
    if(scope) scope.textContent=`${envLabels[state.environment]}${state.query.trim()?' / current search':''} · ${baseCards.length} ${baseCards.length===1?'entry':'entries'} before maturity/source filters`;
  }
  let visibleCount = cards.length;
  search.value = state.query;
  stageSelect.value = state.stage;
  evidenceSelect.value = state.evidence;

  function persistUrl() {
    try {
      const url = new URL(window.location.href);
      const values = { environment: state.environment, stage: state.stage, evidence: state.evidence, q: state.query.trim(), view: state.view };
      for (const [key, value] of Object.entries(values)) {
        if (!value || value === 'all' || (key === 'view' && value === 'list')) url.searchParams.delete(key);
        else url.searchParams.set(key, value);
      }
      window.history.replaceState(null, '', url);
    } catch { /* Reading and filtering still work when history is unavailable. */ }
  }

  function restoreChartCenter() {
    if (chartNumber) chartNumber.textContent = String(visibleCount).padStart(2, '0');
    if (chartCaption) chartCaption.textContent = visibleCount === cards.length ? 'field notes' : 'matching';
  }

  function updateFilters(updateHistory = true) {
    const query = state.query.trim().toLocaleLowerCase();
    let count = 0;
    const visibleIds = new Set();
    const baseCards = [];
    for (const card of cards) {
      const baseMatch = (state.environment === 'all' || card.dataset.env === state.environment) && (!query || card.dataset.search.includes(query));
      if (baseMatch) baseCards.push(card);
      const match = baseMatch
        && (state.stage === 'all' || card.dataset.stage === state.stage)
        && (state.evidence === 'all' || card.dataset.evidence === state.evidence)
        && (!query || card.dataset.search.includes(query));
      card.hidden = !match;
      if (match) { count += 1; visibleIds.add(card.dataset.entry); }
    }
    visibleCount = count;
    for (const row of comparisonRows) row.hidden = !visibleIds.has(row.dataset.comparisonEntry);
    const comparisonCount = document.getElementById('comparison-result-count');
    if(comparisonCount) comparisonCount.textContent=`${count} of ${cards.length} ${cards.length===1?'entry':'entries'} / same filters as the case files`;
    const comparisonEmpty = document.getElementById('comparison-empty');
    if(comparisonEmpty) comparisonEmpty.hidden=count!==0 || cards.length===0;
    const context=document.getElementById('filter-context');
    if(context) context.textContent=[envLabels[state.environment],stageLabels[state.stage],evidenceLabels[state.evidence],query?`Search: ${state.query.trim()}`:''].filter(Boolean).join(' / ');
    updateEvidenceMap(baseCards);
    const filtered = state.environment !== 'all' || state.stage !== 'all' || state.evidence !== 'all' || !!query;
    countOutput.textContent = filtered ? `${count} of ${cards.length} field notes` : `${count} field note${count === 1 ? '' : 's'}`;
    empty.hidden = count !== 0 || cards.length === 0;
    list.dataset.view = state.view;
    environmentButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.env === state.environment)));
    viewButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === state.view)));
    for (const target of chartTargets) {
      const env = target.dataset.chartEnv;
      const stage = target.dataset.chartStage;
      const selected = env !== 'all' && env === state.environment && (stage === 'all' || stage === state.stage);
      if (target.classList.contains('sunburst-segment')) {
        target.setAttribute('aria-pressed', String(selected));
        target.classList.toggle('is-dimmed', (state.environment !== 'all' && env !== state.environment) || (stage !== 'all' && state.stage !== 'all' && stage !== state.stage));
      }
    }
    restoreChartCenter();
    if (updateHistory) persistUrl();
  }

  function resetFilters() {
    state.environment = 'all'; state.stage = 'all'; state.evidence = 'all'; state.query = '';
    search.value = ''; stageSelect.value = 'all'; evidenceSelect.value = 'all';
    updateFilters();
  }
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('reset', event => { event.preventDefault(); resetFilters(); });
  search.addEventListener('input', () => { state.query = search.value; updateFilters(); });
  stageSelect.addEventListener('change', () => { state.stage = stageSelect.value; updateFilters(); });
  evidenceSelect.addEventListener('change', () => { state.evidence = evidenceSelect.value; updateFilters(); });
  for (const button of environmentButtons) button.addEventListener('click', () => {
    state.environment = button.dataset.env; updateFilters();
  });
  for (const button of viewButtons) button.addEventListener('click', () => {
    state.view = button.dataset.view; setReadingMode(); updateFilters();
  });
  document.getElementById('empty-reset').addEventListener('click', () => { resetFilters(); search.focus(); });

  function activateSegment(target) {
    state.environment = target.dataset.chartEnv;
    state.stage = target.dataset.chartStage;
    // Choosing a chart wedge is a new exploration: remove invisible constraints.
    state.evidence = 'all'; state.query = '';
    search.value = ''; evidenceSelect.value = 'all'; stageSelect.value = state.stage;
    updateFilters();
    const selected = state.environment === 'all' ? 'all settings' : envLabels[state.environment];
    countOutput.textContent = `${visibleCount} field note${visibleCount === 1 ? '' : 's'} in ${selected}. ${state.stage === 'all' ? 'All maturity levels.' : 'Maturity filter applied.'}`;
    document.getElementById('dispatches-title').scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
  }
  for (const target of chartTargets) {
    target.addEventListener('click', () => activateSegment(target));
    target.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activateSegment(target); }
    });
    target.addEventListener('pointerenter', () => {
      const env = target.dataset.chartEnv;
      const stage = target.dataset.chartStage;
      const n = brief.entries.filter(entry => (env === 'all' || entry.environments[0] === env) && (stage === 'all' || entry.stage === stage)).length;
      if (chartNumber) chartNumber.textContent = String(n).padStart(2, '0');
      if (chartCaption) chartCaption.textContent = env === 'all' ? 'all entries' : env === 'general' ? 'cross-sector' : env;
    });
    target.addEventListener('pointerleave', restoreChartCenter);
    target.addEventListener('blur', restoreChartCenter);
  }

  for (const cell of evidenceCells) cell.addEventListener('click', () => {
    state.stage=cell.dataset.evidenceStage; state.evidence=cell.dataset.evidenceSource;
    stageSelect.value=state.stage; evidenceSelect.value=state.evidence;
    updateFilters();
    document.getElementById('comparison-title')?.scrollIntoView({behavior:reduceMotion.matches?'auto':'smooth', block:'start'});
  });

  for (const button of document.querySelectorAll('[data-open-sources]')) {
    button.addEventListener('click', () => {
      const id = button.dataset.openSources;
      const detail = document.getElementById(`entry-${id}-detail`);
      const sources = document.getElementById(`entry-${id}-sources`);
      if (detail) detail.open = true;
      if (sources) {
        sources.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
        const link = sources.querySelector('a');
        if (link) link.focus({ preventScroll: true });
      }
    });
  }

  function revealHash() {
    let hash;
    try { hash = decodeURIComponent(window.location.hash.slice(1)); } catch { return; }
    if (!hash.startsWith('entry-')) return;
    const target = document.getElementById(hash);
    const article = target?.closest('[data-entry]');
    if (!article) return;
    if (article.hidden) resetFilters();
    const detail = article.querySelector('details');
    if (detail) detail.open = true;
  }
  document.querySelectorAll('a[href^="#entry-"]').forEach(anchor => anchor.addEventListener('click', () => {
    const target = document.getElementById(anchor.getAttribute('href').slice(1));
    const article = target?.closest('[data-entry]');
    if (!article) return;
    if (article.hidden) resetFilters();
    const detail = article.querySelector('details');
    if (detail) detail.open = true;
  }));
  window.addEventListener('hashchange', revealHash);

  const editionSelect = document.getElementById('edition-select');
  editionSelect?.addEventListener('change', () => {
    const path = editionSelect.value;
    if (/^\/robot\/deployments\/editions\/\d{4}-\d{2}-\d{2}\/$/.test(path)) window.location.assign(path);
  });

  const checkedAt = Date.parse(brief.checked_at);
  const ageHours = (Date.now() - checkedAt) / 3600000;
  const freshness = document.getElementById('freshness-note');
  if (freshness && Number.isFinite(ageHours) && ageHours > 36) {
    const days = Math.floor(ageHours / 24);
    freshness.textContent = `This edition’s source review is ${days} day${days === 1 ? '' : 's'} old. The dated reporting stays available; newer evidence may exist.`;
    freshness.hidden = false;
  }

  // Permanent editions keep their original reporting. Discover later issues
  // from the live manifest so yesterday's bookmark is not a dead end.
  async function checkLatestEdition() {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch('/robot/deployments/latest.json', {
        cache: 'no-cache', credentials: 'omit', signal: controller.signal,
      });
      if (!response.ok) return;
      const latest = await response.json();
      const validDate = value => typeof value === 'string'
        && /^\d{4}-\d{2}-\d{2}$/.test(value)
        && Number.isFinite(Date.parse(`${value}T12:00:00Z`))
        && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
      if (!validDate(latest.date) || !validDate(brief.date)) return;
      const formatDate = value => new Intl.DateTimeFormat('en-US', {
        month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
      }).format(new Date(`${value}T12:00:00Z`));
      if (latest.date > brief.date) {
        const path = `/robot/deployments/editions/${latest.date}/`;
        const notice = document.createElement('p');
        notice.id = 'latest-edition-notice';
        notice.className = 'archive-banner';
        notice.setAttribute('role', 'status');
        notice.append(document.createTextNode(`A newer edition is available: ${formatDate(latest.date)}.`));
        const link = document.createElement('a');
        link.href = `${path}#brief`;
        link.textContent = 'Read the latest edition →';
        notice.append(link);
        document.getElementById('brief')?.prepend(notice);
        if (editionSelect && ![...editionSelect.options].some(option => option.value === path)) {
          const option = document.createElement('option');
          option.value = path;
          option.textContent = `${formatDate(latest.date)} · latest`;
          editionSelect.prepend(option);
        }
      } else if (latest.date === brief.date && freshness) {
        const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/New_York', year: 'numeric', month: '2-digit',
          day: '2-digit', hour: '2-digit', hourCycle: 'h23',
        }).formatToParts(new Date()).map(part => [part.type, part.value]));
        const today = `${parts.year}-${parts.month}-${parts.day}`;
        if (latest.date < today && Number(parts.hour) >= 10) {
          freshness.textContent = `The latest available edition is ${formatDate(latest.date)}. An edition dated ${formatDate(today)} has not been published yet.`;
          freshness.hidden = false;
        }
      }
    } catch {
      // The dated report and its source-review timestamp remain readable offline.
    } finally {
      window.clearTimeout(timeout);
    }
  }

  setReadingMode();
  updateFilters(false);
  revealHash();
  checkLatestEdition();
})();
