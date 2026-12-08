(() => {
  const factor = document.getElementById('factor');
  const output = document.getElementById('value');
  const fill = document.getElementById('fill');
  const data = document.getElementById('interaction-data');
  // Existing published pages carry the unit and values in the select alone.
  const interaction = data ? JSON.parse(data.textContent) : {
    unit: JSON.parse(document.getElementById('unit').textContent),
    points: Array.from(factor.options, option => ({condition: option.textContent, value: Number(option.value)}))
  };
  const mode = interaction.mode || 'select';
  const calculate = x => interaction.slope * x + interaction.intercept;
  const values = mode === 'linear'
    ? [calculate(interaction.min), calculate(interaction.max)]
    : interaction.points.map(point => point.value);
  const maximum = values.reduce((largest, value) => Math.max(largest, Math.abs(value)), 0);
  function describe() {
    const x = Number(factor.value);
    const selected = mode === 'scrub' ? interaction.points[x] : null;
    const value = mode === 'linear' ? calculate(x) : selected ? selected.value : x;
    const condition = mode === 'linear' ? factor.value + ' ' + interaction.input_unit : selected?.condition;
    if (condition) {
      document.getElementById('condition').textContent = condition;
      factor.setAttribute('aria-valuetext', condition + ', ' + interaction.metric + ' ' + Number(value.toPrecision(10)) + ' ' + interaction.unit);
    }
    const display = mode === 'linear' ? Number(value.toPrecision(10)) : value;
    output.textContent = display + ' ' + interaction.unit;
    fill.style.width = (maximum ? Math.abs(value) / maximum * 100 : 0) + '%';
  }
  factor.disabled = false;
  factor.addEventListener(mode === 'select' ? 'change' : 'input', describe);
  describe();
})();
