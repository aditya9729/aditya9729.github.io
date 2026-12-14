(() => {
  const main = document.querySelector('main');
  if (!main) return;
  const isPaper = location.pathname.includes('/robot/papers/');
  const slug = location.pathname.split('/papers/')[1]?.split('/')[0];
  const sections = Array.from(main.querySelectorAll('section')).filter(section => section.querySelector('h2'));
  if (!sections.length) return;
  const key = 'robot-notebook-reading-v1';
  let records = {};
  let available = true;
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '{}');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) records = stored;
  } catch { available = false; }
  const state = records[slug] || {};
  const savedSection = state.section;
  let activeSection = '';

  function updateState(update) {
    Object.assign(state, update);
    if (!slug) return;
    try {
      const latest = JSON.parse(localStorage.getItem(key) || '{}');
      if (latest && typeof latest === 'object' && !Array.isArray(latest)) records = latest;
      records[slug] = { ...records[slug], ...state };
      localStorage.setItem(key, JSON.stringify(records));
    } catch { available = false; }
  }

  const tools = document.createElement('div');
  tools.className = 'reader-tools';
  const label = document.createElement('label');
  label.innerHTML = '<span class="sr-only">Jump to a lesson section</span>';
  const select = document.createElement('select');
  select.className = 'jump-select';
  sections.forEach((section, index) => {
    if (!section.id) section.id = 'lesson-section-' + (index + 1);
    const option = document.createElement('option');
    option.value = section.id;
    option.textContent = section.querySelector('h2').textContent;
    select.append(option);
  });
  label.append(select);
  tools.append(label);
  select.addEventListener('change', () => {
    const target = document.getElementById(select.value);
    if (!target) return;
    history.replaceState(null, '', location.pathname + location.search + '#' + select.value);
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  });

  if (isPaper) {
    const save = document.createElement('button');
    save.className = 'secondary';
    save.type = 'button';
    const read = document.createElement('button');
    read.className = 'secondary';
    read.type = 'button';
    function buttonState() {
      save.textContent = state.saved ? 'Saved ✓' : 'Save lesson';
      save.setAttribute('aria-pressed', String(Boolean(state.saved)));
      read.textContent = state.read ? 'Marked as read ✓' : 'Mark as read';
      read.setAttribute('aria-pressed', String(Boolean(state.read)));
    }
    save.addEventListener('click', () => { updateState({ saved: !state.saved }); buttonState(); });
    read.addEventListener('click', () => { updateState({ read: !state.read }); buttonState(); });
    buttonState();
    tools.append(save, read);
    if (savedSection && document.getElementById(savedSection)) {
      const resume = document.createElement('a');
      resume.className = 'resume-link';
      resume.href = '#' + savedSection;
      resume.textContent = 'Resume reading ↓';
      tools.append(resume);
    }
    if (!available) {
      const notice = document.createElement('span');
      notice.className = 'reader-feedback';
      notice.textContent = 'Progress is available for this visit.';
      tools.append(notice);
    }
  }
  const article = main.querySelector('article.pixel-paper') || main;
  const firstSection = sections[0];
  article.insertBefore(tools, firstSection.parentNode === article ? firstSection : article.firstChild);
  const progress = document.createElement('div');
  progress.className = 'reading-progress';
  progress.setAttribute('aria-hidden', 'true');
  document.body.append(progress);
  let scheduled = false;
  function updateProgress() {
    const maximum = document.documentElement.scrollHeight - innerHeight;
    progress.style.width = (maximum > 0 ? Math.min(100, scrollY / maximum * 100) : 100) + '%';
    let current = '';
    sections.forEach(section => {
      if (section.getBoundingClientRect().top <= innerHeight * .38) current = section.id;
    });
    if (current && current !== activeSection) {
      activeSection = current;
      select.value = current;
      if (isPaper) updateState({ section: current });
    }
    scheduled = false;
  }
  addEventListener('scroll', () => {
    if (!scheduled) { scheduled = true; requestAnimationFrame(updateProgress); }
  }, { passive: true });
  updateProgress();

  document.querySelectorAll('[data-method-map]').forEach(map => {
    const buttons = Array.from(map.querySelectorAll('[data-method-target]'));
    buttons.forEach(button => button.addEventListener('click', () => {
      buttons.forEach(item => {
        const selected = item === button;
        item.setAttribute('aria-pressed', String(selected));
        document.getElementById(item.dataset.methodTarget).hidden = !selected;
      });
    }));
    buttons.forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === 0));
      document.getElementById(button.dataset.methodTarget).hidden = index !== 0;
    });
  });
  main.querySelectorAll('table').forEach(table => {
    if (table.parentElement.classList.contains('table-wrap')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'table-wrap';
    table.replaceWith(wrapper);
    wrapper.append(table);
  });
})();
