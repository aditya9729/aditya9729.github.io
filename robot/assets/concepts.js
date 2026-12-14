(() => {
  const data = document.getElementById('concept-data');
  if (!data) return;
  const model = JSON.parse(data.textContent);
  const svg = document.getElementById('concept-diagram');
  const result = document.getElementById('concept-result');
  const controls = Array.from(document.querySelectorAll('[data-variable]'));
  const colors = { ink: '#1d2e36', active: '#285d57', pale: '#c2d3c7', warm: '#ad613c' };

  function node(name, attributes, text) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', name);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
    if (text !== undefined) element.textContent = text;
    svg.append(element);
    return element;
  }
  function line(x1, y1, x2, y2, color = colors.active, extra = {}) {
    return node('line', { x1, y1, x2, y2, stroke: color, 'stroke-width': 3, ...extra });
  }
  function text(x, y, value, anchor = 'start') {
    return node('text', { x, y, 'text-anchor': anchor }, value);
  }
  function circle(x, y, radius, fill = colors.active, extra = {}) {
    return node('circle', { cx: x, cy: y, r: radius, fill, ...extra });
  }
  function metric(label, value, unit) {
    const paragraph = document.createElement('p');
    paragraph.append(document.createTextNode(label));
    const valueElement = document.createElement('strong');
    valueElement.textContent = value + (unit ? ' ' + unit : '');
    paragraph.append(valueElement);
    result.append(paragraph);
  }

  function update() {
    const values = controls.map(input => Number(input.value));
    controls.forEach((input, index) => {
      const field = model.inputs[index];
      const display = input.value + ' ' + field.unit;
      document.getElementById('read-' + field.id).textContent = display;
      input.setAttribute('aria-valuetext', display);
    });
    const width = Math.max(220, svg.clientWidth);
    svg.setAttribute('viewBox', '0 0 ' + width + ' 180');
    svg.replaceChildren();
    result.replaceChildren();
    const start = 25;
    const end = width - 25;
    const span = end - start;
    const mid = 85;
    switch (model.kind) {
      case 'camera-frames': {
        const yaw = values[0] * Math.PI / 180;
        const x = .4 + .2 * Math.cos(yaw);
        const y = .1 + .2 * Math.sin(yaw);
        const unit = Math.min(span / .8, 220);
        const originX = start + .4 * unit;
        const originY = 140 - .1 * unit;
        line(start, 140, end, 140, colors.pale);
        line(start, 140, start, 20, colors.pale);
        circle(originX, originY, 5, colors.warm);
        line(originX, originY, start + x * unit, 140 - y * unit);
        circle(start + x * unit, 140 - y * unit, 6);
        text(start, 165, 'Base frame');
        text(end, 25, 'Rotated camera ray', 'end');
        metric('Target x in base frame', x.toFixed(3), 'm');
        metric('Target y in base frame', y.toFixed(3), 'm');
        break;
      }
      case 'metric-scale': {
        const factor = values[0];
        const unit = Math.min(span / 65, 8);
        line(start, mid, start + 64 * unit, mid - 8 * unit, colors.pale, { 'stroke-width': 1 });
        line(start, mid, start + 64 * unit, mid + 8 * unit, colors.pale, { 'stroke-width': 1 });
        circle(start, mid, 5);
        line(start + 40 * unit, mid - 5 * unit, start + 40 * unit, mid + 5 * unit, colors.active, { 'stroke-width': 7 });
        line(start + 40 * factor * unit, mid - 5 * factor * unit, start + 40 * factor * unit, mid + 5 * factor * unit, colors.warm, { 'stroke-width': 3, 'stroke-dasharray': '4 3' });
        text(start, width < 360 ? 145 : 160, 'Solid = measured');
        text(width < 360 ? start : end, width < 360 ? 168 : 160, 'Dashed = reconstructed', width < 360 ? 'start' : 'end');
        metric('Estimated depth', (40 * factor).toFixed(0), 'cm');
        metric('Depth error', (400 * Math.abs(factor - 1)).toFixed(0), 'mm');
        metric('Image width', '100', 'px');
        break;
      }
      case 'action-chunks': {
        const count = values[0];
        const executed = Math.min(count, 5);
        const cell = span / 50;
        for (let index = 0; index < count; index += 1) {
          node('rect', { x: start + index * cell, y: 65, width: Math.max(1, cell - 2), height: 38, fill: index < executed ? colors.active : colors.pale });
        }
        text(start, 40, 'Dark steps execute before replanning');
        text(start, 140, '0 s');
        text(end, 140, '2.5 s horizon at 50 steps', 'end');
        metric('Predicted horizon', (count / 20).toFixed(2), 's');
        metric('Executed prefix', (executed / 20).toFixed(2), 's');
        break;
      }
      case 'latency': {
        const delay = values[1] + (values[2] || 0);
        const millimeters = values[0] * delay / 100;
        const x = start + 15 + millimeters / 80 * (span - 45);
        node('rect', { x: start, y: 55, width: span, height: 65, fill: colors.pale, rx: 6 });
        circle(start + 15, mid, 13, 'none', { stroke: colors.active, 'stroke-width': 2, 'stroke-dasharray': '4 3' });
        line(start + 15, mid, x, mid, colors.warm);
        circle(x, mid, 13, colors.active);
        text(start, 35, 'Capture');
        text(end, 145, 'Object at command time', 'end');
        metric('Total delay', delay.toFixed(0), 'ms');
        metric('Object displacement', millimeters.toFixed(2), 'mm');
        break;
      }
      case 'retargeting': {
        const distance = values[0];
        const unit = span / 125;
        const reachable = distance <= 90;
        const elbowX = reachable ? distance / 2 : 45;
        const elbowY = reachable ? Math.sqrt(45 * 45 - elbowX * elbowX) : 0;
        const finalX = reachable ? distance : 90;
        line(start, 130, start + elbowX * unit, 130 - elbowY * unit);
        line(start + elbowX * unit, 130 - elbowY * unit, start + finalX * unit, 130);
        circle(start, 130, 6);
        circle(start + elbowX * unit, 130 - elbowY * unit, 5);
        circle(start + distance * unit, 130, 7, colors.warm);
        text(start, 24, 'Two 45 cm links');
        text(end, 165, 'Target', 'end');
        metric('Beyond maximum reach', Math.max(0, distance - 90).toFixed(0), 'cm');
        metric('Geometric reachability', reachable ? 'Within reach' : 'Unreachable', '');
        break;
      }
      case 'contact': {
        const normal = values[1];
        const friction = values[0] * normal;
        const weight = .5 * 9.81;
        const scale = span / 50;
        text(start, 30, 'Friction capacity');
        node('rect', { x: start, y: 42, width: friction * scale, height: 23, fill: colors.active });
        text(start, 105, 'Weight of a 0.5 kg object');
        node('rect', { x: start, y: 116, width: weight * scale, height: 23, fill: colors.warm });
        metric('Friction capacity', friction.toFixed(2), 'N');
        metric('Weight', weight.toFixed(2), 'N');
        metric('Capacity minus weight', (friction - weight).toFixed(2), 'N');
        break;
      }
      case 'reinforcement-learning': {
        const future = values[0] * 4;
        const unit = span / 5;
        node('rect', { x: start, y: 60, width: unit, height: 40, fill: colors.warm });
        node('rect', { x: start + unit, y: 60, width: future * unit, height: 40, fill: colors.active });
        text(start, 35, 'Immediate reward = 1');
        text(end, 140, 'Future estimate × discount', 'end');
        metric('Discounted future value', future.toFixed(2), 'return units');
        metric('One-step target', (1 + future).toFixed(2), 'return units');
        break;
      }
      case 'deformable-simulation': {
        const extension = 2000 / values[0];
        const endpoint = start + span * .35 + (extension / 40) * span * .55;
        line(start, 45, start, 125, colors.ink, { 'stroke-width': 6 });
        const segments = 16;
        const step = (endpoint - start) / segments;
        let path = 'M' + start + ',' + mid;
        for (let index = 1; index < segments; index += 1) path += 'L' + (start + index * step) + ',' + (mid + (index % 2 ? 14 : -14));
        path += 'L' + endpoint + ',' + mid;
        node('path', { d: path, fill: 'none', stroke: colors.active, 'stroke-width': 3 });
        circle(endpoint, mid, 7, colors.warm);
        text(start, 25, 'Linear spring under a 2 N load');
        text(end, 155, 'Illustrative extension', 'end');
        metric('Extension', extension.toFixed(2), 'mm');
        metric('Stiffness', values[0].toFixed(0), 'N/m');
        break;
      }
      case 'scene-memory': {
        const angle = values[0] * Math.PI / 180;
        const displacement = 2000 * Math.sin(angle);
        const x = end - 10;
        const y = 110 - Math.sin(angle) * span;
        line(start, 110, x, 110, colors.pale);
        line(start, 110, start + (x - start) * Math.cos(angle), y, colors.active);
        circle(start, 110, 6);
        circle(x, 110, 5, colors.warm);
        circle(start + (x - start) * Math.cos(angle), y, 5);
        text(start, 45, 'Pose rotation moves stored objects');
        text(end, 155, 'Object range = 2 m', 'end');
        metric('Cross-track position error', displacement.toFixed(1), 'mm');
        metric('Yaw error', values[0].toFixed(1), 'degrees');
        break;
      }
      default:
        result.textContent = 'Use the worked example above for this concept.';
    }
    svg.setAttribute('aria-label', 'Illustrative calculation. ' + result.textContent);
  }
  controls.forEach(input => { input.disabled = false; input.addEventListener('input', update); });
  new ResizeObserver(update).observe(svg);
  update();
})();
