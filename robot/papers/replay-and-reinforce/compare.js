(() => {
  const task = document.getElementById('task');
  const budget = document.getElementById('budget');
  const panel = document.getElementById('r2-bars');
  const rows = Array.from(document.querySelectorAll('#r2-source tbody tr'));
  function update() {
    const selected = Number(task.value) + 1;
    const heading = document.createElement('h3');
    const taskName = document.querySelector('#r2-source thead tr').cells[selected].textContent;
    heading.textContent = taskName + ' · ' + budget.value + ' source ' + (budget.value === '1' ? 'demonstration' : 'demonstrations');
    const graph = document.createElement('dl');
    for (const method of ['Replay', 'RLPD', 'IBRL', 'R²RL']) {
      const row = rows.find(tr => tr.dataset.name === method && tr.dataset.budget === budget.value);
      const title = document.createElement('dt');
      title.textContent = method;
      const data = document.createElement('dd');
      if (row) {
        const count = Number(row.cells[selected].textContent);
        const segments = document.createElement('span');
        segments.className = 'r2-segments';
        segments.setAttribute('aria-hidden','true');
        for (let i = 0; i < 10; i += 1) {
          const segment = document.createElement('i');
          if (i < count) segment.className = 'filled';
          segments.append(segment);
        }
        data.append(segments, count + '/10');
      } else {
        data.className = 'r2-missing';
        data.textContent = 'Unmeasured';
      }
      graph.append(title,data);
    }
    panel.replaceChildren(heading,graph);
  }
  for (const select of [task,budget]) {
    select.disabled = false;
    select.addEventListener('change',update);
  }
  update();
})();
