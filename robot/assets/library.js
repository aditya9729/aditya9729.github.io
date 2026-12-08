const controls = document.querySelector('.filterbar');
if (controls) {
  const cards = [...document.querySelectorAll('[data-paper]')];
  const status = document.querySelector('#library-status');
  const query = controls.elements.q;
  const topic = controls.elements.topic;
  const embodiment = controls.elements.embodiment;
  function filter() {
    const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let count = 0;
    for (const card of cards) {
      const matches = terms.every(term => card.dataset.search.includes(term))
        && (!topic.value || JSON.parse(card.dataset.topics).includes(topic.value))
        && (!embodiment.value || JSON.parse(card.dataset.embodiments).includes(embodiment.value));
      card.hidden = !matches;
      if (matches) count++;
    }
    status.textContent = count ? count + (count === 1 ? ' paper' : ' papers') : 'No papers match these filters.';
  }
  controls.addEventListener('input', filter);
  controls.addEventListener('submit', event => { event.preventDefault(); filter(); });
  filter();
}
