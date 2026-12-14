(() => {
  const form = document.querySelector('.filterbar');
  if (!form) return;
  const cards = Array.from(document.querySelectorAll('[data-paper]'));
  const status = document.getElementById('library-status');
  const savedButton = document.getElementById('saved-filter');
  const unreadButton = document.getElementById('unread-filter');
  const storageStatus = document.getElementById('storage-status');
  const key = 'robot-notebook-reading-v1';
  // Older cached Pages documents can receive the current script before their HTML refreshes.
  if (!savedButton || !unreadButton) {
    const legacyFilter = () => {
      const query = form.elements.q.value.trim().toLowerCase();
      const topic = form.elements.topic.value;
      const embodiment = form.elements.embodiment.value;
      let count = 0;
      cards.forEach(card => {
        const matches = (card.dataset.search || card.textContent.toLowerCase()).includes(query)
          && (!topic || JSON.parse(card.dataset.topics || '[]').includes(topic))
          && (!embodiment || JSON.parse(card.dataset.embodiments || '[]').includes(embodiment));
        card.hidden = !matches;
        if (matches) count += 1;
      });
      if (status) status.textContent = count + ' of ' + cards.length + ' papers';
    };
    form.addEventListener('input', legacyFilter);
    form.addEventListener('submit', event => { event.preventDefault(); legacyFilter(); });
    legacyFilter();
    return;
  }
  let reading = {};
  let storageAvailable = true;
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '{}');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) reading = stored;
  } catch { storageAvailable = false; }
  const parameters = new URLSearchParams(location.search);
  ['q', 'topic', 'embodiment'].forEach(name => {
    const value = parameters.get(name);
    if (value !== null) form.elements[name].value = value;
  });
  savedButton.setAttribute('aria-pressed', String(parameters.get('saved') === '1'));
  unreadButton.setAttribute('aria-pressed', String(parameters.get('unread') === '1'));

  function persist() {
    try { localStorage.setItem(key, JSON.stringify(reading)); }
    catch { storageAvailable = false; }
  }

  function filter(updateUrl = true) {
    const terms = form.elements.q.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const topic = form.elements.topic.value;
    const embodiment = form.elements.embodiment.value;
    const savedOnly = savedButton.getAttribute('aria-pressed') === 'true';
    const unreadOnly = unreadButton.getAttribute('aria-pressed') === 'true';
    let count = 0;
    cards.forEach(card => {
      const state = reading[card.dataset.slug] || {};
      const match = terms.every(term => card.dataset.search.includes(term))
        && (!topic || JSON.parse(card.dataset.topics).includes(topic))
        && (!embodiment || JSON.parse(card.dataset.embodiments).includes(embodiment))
        && (!savedOnly || state.saved)
        && (!unreadOnly || !state.read);
      card.hidden = !match;
      if (match) count += 1;
      const save = card.querySelector('[data-save]');
      save.setAttribute('aria-pressed', String(Boolean(state.saved)));
      save.textContent = state.saved ? 'Saved ✓' : 'Save';
      save.setAttribute('aria-label', (state.saved ? 'Unsave ' : 'Save ') + card.querySelector('h3').textContent);
      card.querySelector('[data-reading-status]').textContent = state.read ? 'Read ✓' : state.section ? 'In progress' : '';
    });
    status.textContent = count + ' of ' + cards.length + (cards.length === 1 ? ' paper' : ' papers');
    document.getElementById('empty-library').hidden = count !== 0;
    storageStatus.textContent = storageAvailable
      ? 'Saved papers and reading progress stay on this browser.'
      : 'Browser storage is unavailable. Your saved papers will last for this visit.';
    if (updateUrl) {
      const next = new URL(location.href);
      ['q', 'topic', 'embodiment'].forEach(name => {
        const value = form.elements[name].value.trim();
        if (value) next.searchParams.set(name, value);
        else next.searchParams.delete(name);
      });
      [['saved', savedOnly], ['unread', unreadOnly]].forEach(([name, active]) => {
        if (active) next.searchParams.set(name, '1');
        else next.searchParams.delete(name);
      });
      history.replaceState(null, '', next.pathname + next.search + next.hash);
    }
  }

  form.addEventListener('input', () => filter());
  form.addEventListener('submit', event => { event.preventDefault(); filter(); });
  [savedButton, unreadButton].forEach(button => button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    filter();
  }));
  document.getElementById('clear-filters').addEventListener('click', () => {
    form.reset();
    savedButton.setAttribute('aria-pressed', 'false');
    unreadButton.setAttribute('aria-pressed', 'false');
    filter();
    form.elements.q.focus();
  });
  cards.forEach(card => card.querySelector('[data-save]').addEventListener('click', () => {
    const slug = card.dataset.slug;
    reading[slug] = { ...reading[slug], saved: !reading[slug]?.saved };
    persist();
    filter(false);
  }));
  window.addEventListener('storage', event => {
    if (event.key !== key) return;
    try { reading = JSON.parse(event.newValue || '{}') || {}; } catch { return; }
    filter(false);
  });
  filter(false);
})();
