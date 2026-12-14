/* Progressive enhancement only: entries and their primary links are static. */
(() => {
  'use strict';
  const form = document.getElementById('radar-filters');
  const host = document.getElementById('radar-entries');
  const search = document.getElementById('radar-search');
  const topic = document.getElementById('radar-topic');
  const count = document.getElementById('radar-result-count');
  const empty = document.getElementById('radar-empty');
  const reset = document.getElementById('radar-reset');
  if (!form || !host || !search || !topic || !count || !empty || !reset) return;

  const buttons = Array.from(document.querySelectorAll('#radar-kinds button[data-kind]'));
  const kinds = new Set(buttons.map(button => button.dataset.kind));
  const topics = new Set(Array.from(topic.options, option => option.value));
  const normalize = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const entries = Array.from(host.querySelectorAll('article.signal')).map(node => ({
    node,
    kind: node.dataset.kind || '',
    topics: new Set((node.dataset.topics || '').split(/\s+/).filter(Boolean)),
    text: normalize(node.dataset.search || node.textContent)
  }));
  let kind = 'all';

  function readUrl() {
    const params = new URLSearchParams(window.location.search);
    kind = kinds.has(params.get('kind')) ? params.get('kind') : 'all';
    topic.value = topics.has(params.get('topic')) ? params.get('topic') : 'all';
    search.value = (params.get('q') || '').slice(0, 200);
  }

  function updateUrl() {
    try {
      const url = new URL(window.location.href);
      for (const [name, value] of [['kind', kind], ['topic', topic.value], ['q', search.value.trim()]]) {
        if (!value || value === 'all') url.searchParams.delete(name);
        else url.searchParams.set(name, value);
      }
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (error) { /* Filtering also works in restricted or local previews. */ }
  }

  function filter(syncUrl = true) {
    const words = normalize(search.value).trim().split(/\s+/).filter(Boolean);
    let visible = 0;
    for (const entry of entries) {
      const matches = (kind === 'all' || entry.kind === kind)
        && (topic.value === 'all' || entry.topics.has(topic.value))
        && words.every(word => entry.text.includes(word));
      entry.node.hidden = !matches;
      if (matches) visible += 1;
    }
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.kind === kind)));
    count.textContent = entries.length ? `${visible} of ${entries.length} signals` : 'No signals published yet';
    empty.hidden = visible !== 0 || entries.length === 0;
    reset.disabled = kind === 'all' && topic.value === 'all' && !search.value.trim();
    if (syncUrl) updateUrl();
  }

  function clearFilters() {
    kind = 'all';
    search.value = '';
    topic.value = 'all';
    filter();
  }

  // A permanent entry link must also open when a shared filter excludes it.
  function revealHash() {
    let id;
    try { id = decodeURIComponent(window.location.hash.slice(1)); } catch (error) { return; }
    if (!id) return;
    const entry = entries.find(item => item.node.id === id);
    if (!entry) return;
    if (entry.node.hidden) clearFilters();
    window.requestAnimationFrame(() => entry.node.scrollIntoView({ block: 'start', behavior: 'auto' }));
  }

  buttons.forEach(button => {
    button.disabled = false;
    button.addEventListener('click', () => { kind = button.dataset.kind; filter(); });
  });
  search.disabled = false;
  topic.disabled = false;
  search.addEventListener('input', () => filter());
  topic.addEventListener('change', () => filter());
  form.addEventListener('submit', event => { event.preventDefault(); filter(); });
  form.addEventListener('reset', event => { event.preventDefault(); clearFilters(); });
  document.getElementById('radar-empty-reset')?.addEventListener('click', () => {
    clearFilters();
    search.focus();
  });
  window.addEventListener('popstate', () => { readUrl(); filter(false); revealHash(); });
  window.addEventListener('hashchange', revealHash);
  readUrl();
  filter(false);
  revealHash();

  const landscapeCount = document.getElementById('landscape-count');
  if (landscapeCount) {
    const total = document.querySelectorAll('.landscape-list > .landscape-row').length;
    landscapeCount.textContent = total ? `${total} notes` : '';
  }

  const checked = document.querySelector('#radar-checked time[datetime]');
  const age = document.getElementById('radar-age');
  if (!checked || !age) return;
  const timestamp = Date.parse(checked.dateTime);
  if (!Number.isFinite(timestamp)) return;
  // Eight-hour cadence plus four hours for research and publication.
  function updateAge() {
    const elapsed = Date.now() - timestamp;
    age.hidden = false;
    age.dataset.stale = String(elapsed >= 12 * 60 * 60 * 1000);
    if (elapsed < 0) {
      age.textContent = 'Check timestamp is ahead of this device’s clock.';
      return;
    }
    const minutes = Math.floor(elapsed / 60000);
    const hours = Math.floor(minutes / 60);
    const when = minutes < 1 ? 'less than a minute ago'
      : minutes < 60 ? `${minutes} min ago`
      : `${hours} h ${minutes % 60} min ago`;
    age.textContent = `Checked ${when}.` + (hours >= 12 ? ' Sources may have changed since.' : '');
  }
  updateAge();
  window.setInterval(updateAge, 60000);
})();
