(() => {
  'use strict';
  const lab = document.querySelector('#workbench');
  const at = id => document.getElementById(id);
  const speed = at('belt-speed');
  const model = at('model-latency');
  const delay = at('io-delay');
  const extra = at('extra');
  const replay = at('replay');
  const reset = at('reset');
  const controls = [speed, model, delay];
  let frame = 0;
  const origin = 72;
  const scaleWidth = 412;

  function formatTick(value) {
    return Number(value.toFixed(2)).toString();
  }

  function sample() {
    const duration = Number(model.value) + Number(delay.value);
    const travel = Number(speed.value) * duration / 100;
    // Expand the ruler in steps to keep small offsets legible.
    const extent = [10, 20, 40, 80, 120].find(mark => mark >= travel);
    return {duration, travel, extent};
  }

  function draw(travel, extent) {
    const distance = travel / extent * scaleWidth;
    at('cup').setAttribute('transform', 'translate(' + (origin + distance) + ' 0)');
    at('measure').setAttribute('d', 'M' + origin + ' 132v7m0-3h' + distance + 'm0-3v7');
    for (let i = 1; i <= 4; i += 1) {
      at('tick' + i).textContent = formatTick(extent * i / 4) + (i === 4 ? ' mm' : '');
    }
  }

  function update(comparison = '') {
    cancelAnimationFrame(frame);
    const {duration, travel, extent} = sample();
    at('speed-label').value = speed.value + ' cm/s';
    at('model-label').value = model.value + ' ms';
    at('io-label').value = delay.value + ' ms';
    const distance = document.createElement('strong');
    distance.textContent = travel.toFixed(2) + ' mm';
    at('readout').replaceChildren(distance, ' of cup travel in ' + duration + ' ms.' + comparison);
    at('conveyor-desc').textContent = 'At ' + speed.value + ' centimeters per second and ' + duration +
      ' milliseconds of total delay, the cup center moves ' + travel.toFixed(2) + ' millimeters.';
    extra.disabled = Number(delay.value) + 50 > Number(delay.max);
    replay.disabled = travel === 0;
    draw(travel, extent);
  }

  controls.forEach(input => input.addEventListener('input', () => update()));
  extra.addEventListener('click', () => {
    const before = sample().travel;
    delay.value = String(Number(delay.value) + 50);
    update(' The added 50 ms accounts for ' + (sample().travel - before).toFixed(2) + ' mm.');
  });
  reset.addEventListener('click', () => {
    controls.forEach(input => { input.value = input.defaultValue; });
    update();
  });
  replay.addEventListener('click', () => {
    cancelAnimationFrame(frame);
    const {travel, extent} = sample();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      draw(travel, extent);
      return;
    }
    const start = performance.now();
    function animate(time) {
      const fraction = Math.min(1, (time - start) / 1600);
      draw(travel * fraction, extent);
      if (fraction < 1) frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
  });
  lab.querySelectorAll('input,button').forEach(control => { control.disabled = false; });
  update();
})();
