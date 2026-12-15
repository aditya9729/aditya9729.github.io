/* Illustrative sequential arithmetic, never a measured inference benchmark. */
(() => {
  'use strict';
  const root = document.getElementById('latency-lab');
  const controls = document.getElementById('latency-controls');
  const chart = document.getElementById('inference-budget-chart');
  if (!root || !controls || !chart) return;
  const keys = ['sensing', 'network', 'model', 'horizon', 'jitter'];
  const fields = Object.fromEntries(keys.map(key => [key, document.getElementById(`latency-${key}`)]));
  if (keys.some(key => !fields[key])) return;
  const defaults = { sensing: 35, network: 20, model: 100, horizon: 400, jitter: 40 };
  const presets = {
    'on-device': { label: 'On-device illustrative', sensing: 25, network: 0, model: 75, horizon: 400, jitter: 20 },
    network: { label: 'Network delay illustrative', sensing: 35, network: 220, model: 100, horizon: 400, jitter: 60 },
    saturated: { label: 'Compute saturation illustrative', sensing: 35, network: 20, model: 420, horizon: 400, jitter: 80 },
  };
  const stages = [
    { key: 'sensing', label: 'Capture + preprocessing', color: '#7b9d88' },
    { key: 'network', label: 'Combined transfer', color: '#8aaabd' },
    { key: 'model', label: 'Model compute', color: '#e5b748' },
    { key: 'command', label: 'Command delivery', color: '#b895b9' },
  ];
  const presetButtons = [...root.querySelectorAll('[data-latency-preset]')];
  const ns = 'http://www.w3.org/2000/svg';
  let lastValues = defaults;
  let announceTimer;

  function svgElement(name, attributes = {}, text) {
    const element = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    if (text !== undefined) element.textContent = String(text);
    return element;
  }

  function axisFor(maximum, width) {
    const intervals = width < 420 ? 4 : 5;
    const rough = Math.max(10, maximum / intervals);
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const fraction = rough / magnitude;
    const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude;
    return { step, max: Math.ceil(maximum / step) * step };
  }

  function draw(values) {
    const width = Math.max(276, Math.round(chart.clientWidth || 660));
    const left = 18, right = width - 18, plotWidth = right - left;
    const total = values.sensing + values.network + values.model + 10;
    const withAllowance = total + values.jitter;
    const margin = values.horizon - withAllowance;
    const axis = axisFor(Math.max(values.horizon, withAllowance), width);
    const x = time => left + time / axis.max * plotWidth;
    const nodes = [];
    const add = (name, attributes = {}, text) => { const el = svgElement(name, attributes, text); nodes.push(el); return el; };
    chart.setAttribute('viewBox', `0 0 ${width} 338`);
    add('title', { id: 'il-chart-title' }, 'Illustrative action arrival and execution budget');
    add('desc', { id: 'il-chart-desc' }, `Nominal action arrival: ${total} milliseconds. With ${values.jitter} milliseconds of extra allowance: ${withAllowance} milliseconds. Executed prefix: ${values.horizon} milliseconds. ${margin >= 0 ? `${margin} milliseconds of remaining margin.` : `${-margin} milliseconds beyond the budget.`} All values are illustrative.`);
    const defs = add('defs');
    const pattern = svgElement('pattern', { id: 'il-jitter-pattern', width: 7, height: 7, patternUnits: 'userSpaceOnUse' });
    pattern.append(svgElement('rect', { width: 7, height: 7, fill: '#f4d9ca' }), svgElement('path', { d: 'M-1 1 1-1M0 7 7 0M6 8 8 6', stroke: '#a96b52', 'stroke-width': 1 }));
    defs.append(pattern);
    for (let tick = 0; tick <= axis.max; tick += axis.step) {
      add('line', { x1: x(tick), x2: x(tick), y1: 56, y2: 302, stroke: '#cdd7c5', 'stroke-dasharray': '3 5' });
      add('text', { x: x(tick), y: 322, fill: '#516954', 'font-size': 12, 'font-family': 'system-ui,sans-serif', 'text-anchor': tick === 0 ? 'start' : tick === axis.max ? 'end' : 'middle' }, `${tick}${tick === axis.max ? ' ms' : ''}`);
    }
    const label = (text, time, y) => {
      add('text', { x: left, y, fill: '#173e32', 'font-size': 12, 'font-weight': 600, 'font-family': 'system-ui,sans-serif' }, text);
      add('text', { x: right, y, fill: '#173e32', 'font-size': 12, 'font-family': 'system-ui,sans-serif', 'text-anchor': 'end' }, `${time} ms`);
    };
    label('Executed prefix', values.horizon, 47);
    label(width < 390 ? 'Nominal arrival' : 'Nominal inference path', total, 127);
    label(width < 390 ? 'With extra allowance' : 'Inference + extra allowance', withAllowance, 207);
    add('rect', { x: left, y: 61, width: x(values.horizon) - left, height: 27, rx: 4, fill: '#d5dfcb' });
    let cursor = 0;
    for (const stage of stages) {
      const delay = stage.key === 'command' ? 10 : values[stage.key];
      if (delay) add('rect', { x: x(cursor), y: 141, width: x(cursor + delay) - x(cursor), height: 27, fill: stage.color });
      cursor += delay;
    }
    add('rect', { x: left, y: 221, width: x(total) - left, height: 27, rx: 3, fill: '#aab9a6' });
    if (values.jitter) add('rect', { x: x(total), y: 221, width: x(withAllowance) - x(total), height: 27, fill: 'url(#il-jitter-pattern)' });
    const statusColor = margin < 0 ? '#a14d35' : margin === 0 ? '#866219' : '#3d7558';
    add('line', { x1: x(values.horizon), x2: x(values.horizon), y1: 55, y2: 279, stroke: statusColor, 'stroke-width': 1.8, 'stroke-dasharray': '5 4' });
    add('line', { x1: x(withAllowance), x2: x(values.horizon), y1: 265, y2: 265, stroke: statusColor, 'stroke-width': 1.7 });
    for (const time of [withAllowance, values.horizon]) add('line', { x1: x(time), x2: x(time), y1: 261, y2: 269, stroke: statusColor, 'stroke-width': 1.7 });
    const marginLabel = margin > 0 ? `${margin} ms spare` : margin === 0 ? 'No margin' : `${-margin} ms overrun`;
    const center = (x(values.horizon) + x(withAllowance)) / 2;
    const safeCenter = Math.max(left + 64, Math.min(right - 64, center));
    add('text', { x: safeCenter, y: 286, 'text-anchor': 'middle', fill: statusColor, 'font-size': 12, 'font-weight': 600, 'font-family': 'system-ui,sans-serif' }, marginLabel);
    add('line', { x1: left, x2: right, y1: 302, y2: 302, stroke: '#768d78' });
    chart.replaceChildren(...nodes);
  }

  function readValues() {
    return Object.fromEntries(keys.map(key => {
      const field = fields[key];
      const value = Number(field.value);
      return [key, Number.isFinite(value) ? Math.max(Number(field.min), Math.min(Number(field.max), value)) : defaults[key]];
    }));
  }

  function update(announce = true) {
    const values = readValues();
    lastValues = values;
    const total = values.sensing + values.network + values.model + 10;
    const withAllowance = total + values.jitter;
    const margin = values.horizon - withAllowance;
    for (const key of keys) {
      document.getElementById(`${key}-value`).textContent = `${values[key]} ms`;
      fields[key].setAttribute('aria-valuetext', `${values[key]} milliseconds`);
    }
    document.getElementById('latency-total').textContent = String(total);
    document.getElementById('latency-tail-total').textContent = String(withAllowance);
    document.getElementById('nominal-margin').textContent = `${values.horizon - total} ms`;
    const delays = stages.map(stage => ({ ...stage, value: stage.key === 'command' ? 10 : values[stage.key] }));
    const largest = Math.max(...delays.map(stage => stage.value));
    document.getElementById('latency-bottleneck').textContent = `${delays.filter(stage => stage.value === largest).map(stage => stage.label).join(' + ')} · ${largest} ms${delays.filter(stage => stage.value === largest).length > 1 ? ' each' : ''}`;
    const heading = margin > 0 ? `${margin} ms of margin` : margin === 0 ? 'No timing margin' : `${-margin} ms beyond the budget`;
    document.getElementById('budget-margin').textContent = heading;
    document.getElementById('budget-explanation').textContent = margin > 0
      ? `Including ${values.jitter} ms of assumed extra delay, replacement actions arrive before this example’s executed prefix ends. Timing margin alone does not establish successful control.`
      : margin === 0
        ? 'Replacement actions arrive exactly as the executed prefix ends. There is no remaining allowance beyond the assumptions you entered.'
        : `The executed prefix ends ${-margin} ms before replacement actions arrive under these assumptions. The diagram extends beyond the deadline to show the full overrun.`;
    const verdict = document.getElementById('lab-verdict');
    verdict.dataset.budgetState = margin < 0 ? 'over' : margin === 0 ? 'tight' : 'within';
    let clock = 0;
    for (const stage of [...delays, { key: 'jitter', value: values.jitter }]) {
      clock += stage.value;
      root.querySelector(`[data-lab-delay="${stage.key}"]`).textContent = `${stage.value} ms`;
      root.querySelector(`[data-lab-clock="${stage.key}"]`).textContent = `${clock} ms`;
    }
    draw(values);
    if (announce) {
      window.clearTimeout(announceTimer);
      announceTimer = window.setTimeout(() => {
        document.getElementById('lab-announcement').textContent = `Illustrative nominal arrival ${total} milliseconds; including allowance ${withAllowance} milliseconds. ${heading}.`;
      }, 200);
    }
  }

  function selectPreset(name) {
    const preset = presets[name];
    if (!preset) return;
    for (const key of keys) fields[key].value = String(preset[key]);
    presetButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.latencyPreset === name)));
    document.getElementById('lab-preset-name').textContent = preset.label;
    update();
  }

  controls.querySelectorAll('input,button').forEach(element => { element.disabled = false; });
  presetButtons.forEach(button => { button.disabled = false; button.addEventListener('click', () => selectPreset(button.dataset.latencyPreset)); });
  controls.addEventListener('submit', event => event.preventDefault());
  controls.addEventListener('input', () => {
    presetButtons.forEach(button => button.setAttribute('aria-pressed', 'false'));
    document.getElementById('lab-preset-name').textContent = 'Custom assumptions';
    update();
  });
  controls.addEventListener('reset', event => {
    event.preventDefault();
    for (const key of keys) fields[key].value = String(defaults[key]);
    presetButtons.forEach(button => button.setAttribute('aria-pressed', 'false'));
    document.getElementById('lab-preset-name').textContent = 'Custom example';
    update();
  });
  if ('ResizeObserver' in window) new ResizeObserver(() => draw(lastValues)).observe(chart);
  else window.addEventListener('resize', () => draw(lastValues));
  update(false);
})();
