const byId = id => document.getElementById(id);
const ownerOrigin='http://127.0.0.1:8764';
let pending, popup, timer;
function pick(file){if(!file)return;if(file.size>60*1024*1024){byId('status').textContent='Choose a full-text PDF under 60 MiB.';return;}if(!/\.pdf$/i.test(file.name)&&file.type!=='application/pdf'){byId('status').textContent='Choose a PDF file.';return;}pending=file;byId('fileName').textContent=file.name+' · '+(file.size/1048576).toFixed(1)+' MiB';byId('source').value='';}
byId('pdf').onchange=e=>pick(e.target.files[0]);
byId('source').oninput=()=>{pending=null;byId('pdf').value='';byId('fileName').textContent='';};
const zone=byId('drop');
zone.ondragover=e=>{e.preventDefault();zone.classList.add('over');};zone.ondragleave=()=>zone.classList.remove('over');
zone.ondrop=e=>{e.preventDefault();zone.classList.remove('over');const f=e.dataTransfer.files[0];if(f)pick(f);else{byId('source').value=e.dataTransfer.getData('text/uri-list')||e.dataTransfer.getData('text/plain');byId('source').dispatchEvent(new Event('input'));}};
document.addEventListener('paste', e=>{const f=e.clipboardData?.files[0];if(f){e.preventDefault();pick(f);}});
byId('go').onclick=()=>{
  if(!pending&&!byId('source').value.trim()){byId('status').textContent='Paste an arXiv ID, project link or X post, or choose a PDF.';byId('source').focus();return;}
  byId('status').textContent='Waiting for the signed-in owner desk on this computer…';
  popup=window.open(ownerOrigin+'/','robotOwnerDesk');
  if(!popup){byId('setup').open=true;byId('status').textContent='Allow the owner-desk tab to open, or open the private console and submit the source there.';return;}
  clearTimeout(timer);timer=setTimeout(()=>{byId('setup').open=true;byId('status').textContent='The owner desk has not acknowledged receipt. Start it and sign in on this computer, then retry. You can also open the private desk directly.';},5000);
};
window.addEventListener('message',e=>{
  if(e.origin!==ownerOrigin||e.source!==popup)return;
  if(e.data?.type==='robot-ready')popup.postMessage({type:'robot-intake',source:byId('source').value.trim(),file:pending},ownerOrigin);
  if(e.data?.type==='robot-received'){clearTimeout(timer);byId('status').textContent='Source received by your private owner desk. Continue there to confirm metadata.';}
});
