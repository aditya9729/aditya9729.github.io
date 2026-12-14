const byId = id => document.getElementById(id);
const ownerOrigin = 'http://127.0.0.1:8764';
const maxFileBytes = 60 * 1024 * 1024;
let pendingFile = null;
let popup = null;
let timer = null;
let submission = null;

function status(message, isError = false) {
  byId('status').textContent = message;
  byId('status').classList.toggle('error', isError);
}

function endHandoff() {
  clearTimeout(timer);
  submission = null;
  byId('go').disabled = false;
  byId('go').removeAttribute('aria-busy');
}

function clearFile() {
  pendingFile = null;
  byId('pdf').value = '';
  byId('fileName').textContent = '';
  byId('fileSelection').hidden = true;
}

function pick(file) {
  if (!file) return;
  endHandoff();
  clearFile();
  if (file.size > maxFileBytes) {
    status('This file exceeds 60 MiB. Choose a smaller full-text PDF or paste its primary link.', true);
    return;
  }
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    status('Choose a PDF file or paste the paper’s primary link.', true);
    return;
  }
  pendingFile = file;
  byId('source').value = '';
  byId('copySource').disabled = true;
  byId('fileName').textContent = file.name + ' · ' + (file.size / 1048576).toFixed(1) + ' MiB';
  byId('fileSelection').hidden = false;
  status('PDF selected. Continue to the owner desk to confirm the paper.');
}

function sourceChanged() {
  endHandoff();
  clearFile();
  byId('source').removeAttribute('aria-invalid');
  byId('copySource').disabled = !byId('source').value.trim();
  status('');
}

function isSource(value) {
  const arxiv = /^(?:arxiv:\s*)?(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i;
  if (arxiv.test(value)) return true;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !!url.hostname;
  } catch {
    return false;
  }
}

async function copy(text, confirmation) {
  try {
    await navigator.clipboard.writeText(text);
    status(confirmation);
  } catch {
    status('Clipboard access is unavailable. Select the text and copy it using your browser.', true);
  }
}

byId('pdf').addEventListener('change', event => pick(event.target.files[0]));
byId('source').addEventListener('input', sourceChanged);
byId('removeFile').addEventListener('click', () => {
  endHandoff();
  clearFile();
  status('PDF removed. Choose a source to continue.');
  byId('source').focus();
});
byId('copySource').addEventListener('click', () => copy(byId('source').value.trim(), 'Source copied. You can paste it into the owner desk on your computer.'));
byId('copyCommands').addEventListener('click', () => copy(byId('setupCommands').textContent, 'Setup commands copied. Run them from the repository root on your computer.'));
byId('setupLink').addEventListener('click', () => { byId('setup').open = true; });

const zone = byId('drop');
zone.addEventListener('dragover', event => { event.preventDefault(); zone.classList.add('over'); });
zone.addEventListener('dragleave', () => zone.classList.remove('over'));
zone.addEventListener('drop', event => {
  event.preventDefault();
  zone.classList.remove('over');
  const file = event.dataTransfer.files[0];
  if (file) {
    pick(file);
    return;
  }
  const text = event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain');
  byId('source').value = text.split(/\r?\n/).find(line => line.trim() && !line.startsWith('#')) || '';
  sourceChanged();
});
document.addEventListener('paste', event => {
  const file = event.clipboardData?.files[0];
  if (file) { event.preventDefault(); pick(file); }
});

byId('paperForm').addEventListener('submit', event => {
  event.preventDefault();
  const source = byId('source').value.trim();
  if (!pendingFile && !isSource(source)) {
    status('Enter an arXiv ID, a full public URL, or choose a PDF.', true);
    byId('source').setAttribute('aria-invalid', 'true');
    byId('source').focus();
    return;
  }
  endHandoff();
  submission = { type: 'robot-intake', source, file: pendingFile };
  status('Opening the signed-in owner desk on this computer…');
  byId('go').disabled = true;
  byId('go').setAttribute('aria-busy', 'true');
  popup = window.open(ownerOrigin + '/', 'robotOwnerDesk');
  if (!popup) {
    endHandoff();
    byId('setup').open = true;
    status('Your browser blocked the owner-desk tab. Allow the tab and retry, or submit the source directly in your private desk.', true);
    return;
  }
  timer = setTimeout(() => {
    endHandoff();
    byId('setup').open = true;
    status('The owner desk has not connected. Start it on this computer, open its private sign-in link in this browser, then retry. Your source is still here.', true);
  }, 6000);
});

window.addEventListener('message', event => {
  if (event.origin !== ownerOrigin || event.source !== popup || !submission) return;
  if (event.data?.type === 'robot-ready') popup.postMessage(submission, ownerOrigin);
  if (event.data?.type === 'robot-received') {
    endHandoff();
    status('Received by your private owner desk. Continue in that tab to confirm the title, authors and version.');
  }
});
