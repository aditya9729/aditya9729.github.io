const factor = document.getElementById('factor');
const unit = JSON.parse(document.getElementById('unit').textContent);
function describe() { document.getElementById('value').textContent = factor.value + ' ' + unit; }
factor.addEventListener('change', describe);
describe();
