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
  const validEnvironments = new Set(['all', 'homes', 'hotels', 'grocery', 'general']);
  const validStages = new Set(['all', 'deployed', 'pilot', 'announced', 'demo', 'research']);
  const validEvidence = new Set(['all', 'vendor', 'customer', 'independent', 'paper']);
  const params = new URLSearchParams(window.location.search);
  const state = {
    environment: validEnvironments.has(params.get('environment')) ? params.get('environment') : 'all',
    stage: validStages.has(params.get('stage')) ? params.get('stage') : 'all',
    evidence: validEvidence.has(params.get('evidence')) ? params.get('evidence') : 'all',
    query: (params.get('q') || '').slice(0, 200),
    view: params.get('view') === 'list' ? 'list' : 'cards',
  };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let visibleCount = cards.length;
  search.value = state.query;
  stageSelect.value = state.stage;
  evidenceSelect.value = state.evidence;

  function persistUrl() {
    try {
      const url = new URL(window.location.href);
      const values = { environment: state.environment, stage: state.stage, evidence: state.evidence, q: state.query.trim(), view: state.view };
      for (const [key, value] of Object.entries(values)) {
        if (!value || value === 'all' || (key === 'view' && value === 'cards')) url.searchParams.delete(key);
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
    for (const card of cards) {
      const match = (state.environment === 'all' || card.dataset.env === state.environment)
        && (state.stage === 'all' || card.dataset.stage === state.stage)
        && (state.evidence === 'all' || card.dataset.evidence === state.evidence)
        && (!query || card.dataset.search.includes(query));
      card.hidden = !match;
      if (match) count += 1;
    }
    visibleCount = count;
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
    state.view = button.dataset.view; updateFilters();
  });
  document.getElementById('empty-reset').addEventListener('click', () => { resetFilters(); search.focus(); });

  function activateSegment(target) {
    state.environment = target.dataset.chartEnv;
    state.stage = target.dataset.chartStage;
    // Choosing a chart wedge is a new exploration: remove invisible constraints.
    state.evidence = 'all'; state.query = '';
    search.value = ''; evidenceSelect.value = 'all'; stageSelect.value = state.stage;
    updateFilters();
    const selected = state.environment === 'all' ? 'all settings' : state.environment === 'general' ? 'cross-sector' : state.environment;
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

  // The timing lab is intentionally simple arithmetic, not an inference service.
  const controls = document.getElementById('latency-controls');
  if (controls) {
    const fields = Object.fromEntries(['sensing', 'network', 'model', 'horizon'].map(key => [key, document.getElementById(`latency-${key}`)]));
    controls.querySelectorAll('input,button').forEach(element => { element.disabled = false; });
    let announceTimer;
    function updateBudget(announce = true) {
      const values = Object.fromEntries(Object.entries(fields).map(([key, element]) => [key, Number(element.value)]));
      const command = 10;
      const total = values.sensing + values.network + values.model + command;
      const margin = values.horizon - total;
      for (const [key, value] of Object.entries(values)) {
        document.getElementById(`${key}-value`).textContent = `${value} ms`;
        fields[key].setAttribute('aria-valuetext', `${value} milliseconds`);
      }
      document.getElementById('latency-total').textContent = String(total);
      for (const [key, value] of Object.entries({ sensing: values.sensing, network: values.network, model: values.model, command })) {
        const part = document.querySelector(`[data-latency-part="${key}"]`);
        if (part) part.style.flexBasis = `${value / total * 100}%`;
        if (part) part.style.display = value === 0 ? 'none' : '';
      }
      document.getElementById('horizon-fill').style.width = `${Math.min(100, total / values.horizon * 100)}%`;
      document.querySelector('.lab-result').classList.toggle('over-budget', margin < 0);
      const heading = margin > 0 ? `${margin} ms of margin` : margin === 0 ? 'No timing margin' : `${Math.abs(margin)} ms beyond the horizon`;
      const explanation = margin > 0 ? 'The next prediction arrives before this illustrative action chunk ends.' : margin === 0 ? 'The prediction arrives exactly as this chunk ends, leaving no room for jitter.' : 'The current chunk would end before the next prediction arrives. Shorter inference, less delay, or a different execution strategy would be needed.';
      document.getElementById('budget-margin').textContent = heading;
      document.getElementById('budget-explanation').textContent = explanation;
      if (announce) {
        window.clearTimeout(announceTimer);
        announceTimer = window.setTimeout(() => {
          document.getElementById('lab-announcement').textContent = `Illustrative sensor-to-action delay: ${total} milliseconds. ${heading}.`;
        }, 250);
      }
    }
    controls.addEventListener('submit', event => event.preventDefault());
    controls.addEventListener('input', () => updateBudget());
    controls.addEventListener('reset', () => window.requestAnimationFrame(() => updateBudget()));
    updateBudget(false);
  }
  updateFilters(false);
  revealHash();
})();
