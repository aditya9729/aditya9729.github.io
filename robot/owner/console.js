const $ = id => document.getElementById(id);
const publicOrigin = 'https://aditya9729.github.io';
let job, timer, chosen, sessionOK = false;
function make(tag, text = '') { const n = document.createElement(tag); n.textContent = text; return n; }
function action(name, fn) { const b = make('button', name); b.onclick = () => safe(fn); return b; }
function anchor(label, url) { const a=make('a',label); a.href=url; a.target='_blank'; a.rel='noopener'; return a; }
function entry(label, value, area=false) { const el=make('label',label); const i=make(area?'textarea':'input'); i.value=value; el.append(i); return [el,i]; }
function fail(err) { $('err').textContent = err.message || String(err); }
async function safe(fn) { try { $('err').textContent=''; await fn(); } catch(e) { fail(e); } }
async function api(route, payload) { const r=await fetch(route,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}); const obj=await r.json(); if(!r.ok) throw Error(obj.error || 'Request failed'); return obj; }
function fileData(file){return new Promise((resolve,reject)=>{const fr=new FileReader();fr.onerror=()=>reject(Error('Could not read file.'));fr.onload=()=>resolve(fr.result.split(',')[1]);fr.readAsDataURL(file);});}
async function start(){const file=chosen||$('file').files[0];if(file&&file.size>60*1024*1024)throw Error('Choose a PDF smaller than 60 MiB.');if(!file&&!$('source').value.trim())throw Error('Enter a source or select a PDF.');const arg=file?{file:await fileData(file)}:{source:$('source').value.trim()};show(await api('/api/start',arg));}
function setFile(f){chosen=f;if(f){$('source').value='';$('drop').setAttribute('title',f.name);let t=$('filename');if(!t){t=make('p');t.id='filename';$('drop').append(t);}t.textContent='Selected: '+f.name;}}
function setupDrop(){const d=$('drop');d.ondragover=e=>{e.preventDefault();d.classList.add('over');};d.ondragleave=()=>d.classList.remove('over');d.ondrop=e=>{e.preventDefault();d.classList.remove('over');setFile(e.dataTransfer.files[0]);};$('file').onchange=()=>setFile($('file').files[0]);$('source').oninput=()=>{chosen=null;$('file').value='';const v=$('filename');if(v)v.remove();};}
async function send(path,data={}){show(await api('/api/'+path,{job,...data}));}
function show(s){
  clearTimeout(timer);job=s.id;sessionStorage.setItem('robot-job',job);$('work').hidden=false;$('status').textContent=s.status;
  const panel=$('panel');panel.replaceChildren();
  if(s.error)panel.append(make('p',s.error));
  if(s.message)panel.append(make('p',s.message));
  if(['resolving','extracting','publishing','generating'].includes(s.status)){
    panel.append(make('p',({resolving:'Following source links and checking metadata…',extracting:'Extracting full text and rendering figure sheets…',publishing:'Updating the dated history and pushing the reviewed lesson…',generating:'The authenticated reviewer is reading the paper and figures…'})[s.status]));
    timer=setTimeout(()=>safe(async()=>show(await api('/api/'+job+'/state'))),1300);return;
  }
  if(s.status==='choose'){
    for(const u of s.choices){const row=make('div');row.append(action('Resolve '+u,()=>send('choose',{source:u})));panel.append(row);}return;
  }
  if(s.status==='confirm' || s.status==='error' && s.failed==='extracting'){
    const m=s.metadata; const [tl,title]=entry('Title',m.title);const [al,authors]=entry('Authors · one per line',(m.authors||[]).join('\n'),true);
    panel.append(make('h2',m.kind==='note'?'Research note · no paper identified':'Confirm paper'),tl,al,make('p','Version: '+m.version+' · First published: '+(m.published||'unverified')+(m.revised?' · Revised: '+m.revised:'')));
    panel.append(m.source?anchor('Primary source',m.source):make('p','Source: private PDF on this computer.'));
    if(s.existing){panel.append(make('p',s.existing.duplicate?'This version already has a reviewed lesson.':'An earlier version has a reviewed lesson.'),anchor('Open existing lesson',s.existing.url||publicOrigin+'/robot/papers/'+s.existing.slug+'/'));}
    let related;if(s.possible){const l=make('label');related=make('input');related.type='checkbox';l.append(related,document.createTextNode(' Link as a revision of the similarly titled lesson: '+s.possible));panel.append(l,make('p','Leave unchecked to keep separate papers.'));}
    let note;if(m.kind==='note'){panel.append(make('p',m.excerpt));const field=entry('Your public note','','textarea');panel.append(field[0]);note=field[1];}
    panel.append(action(m.kind==='note'?'Preview research note':'Confirm and process full paper',()=>send('confirm',{title:title.value,authors:authors.value.split('\n'),note:note?.value,related:!!related?.checked})));return;
  }
  if(s.status==='ready' || s.status==='error' && s.failed==='generating' || s.status==='review' && s.metadata.kind==='paper'){
    panel.append(anchor('Download private evidence packet','/api/'+job+'/packet'),make('p','The packet contains the original PDF, extracted text, visual page sheets, and a writing assignment. Generating with Codex sends paper content to your configured model provider. Only the reviewed lesson is published.'));
    panel.append(action('Generate with my signed-in Codex',()=>send('generate')));
    const [el,i]=entry('Or import reviewed lesson JSON','',true);i.rows=5;panel.append(el,action('Validate and preview JSON',()=>send('draft',{draft:JSON.parse(i.value)})));
  }
  if(s.status==='review'||s.status==='error'&&s.failed==='publishing'){
    panel.append(make('h2','Publication review'),anchor('Open private lesson preview','/api/'+job+'/preview'),make('p','The reviewed lesson and citation metadata will be public at aditya9729.github.io/robot/. The original PDF, private notes and page images stay on this computer.'));
    const lab=make('label');const ok=document.createElement('input');ok.type='checkbox';lab.append(ok,document.createTextNode(' I reviewed the lesson, source references and publication destination.'));
    const btn=action('Publish reviewed lesson',()=>send('publish',{confirmed:true}));btn.disabled=true;ok.onchange=()=>btn.disabled=!ok.checked;panel.append(lab,btn);
  }
  if(s.status==='awaiting')panel.append(action('Check live publication',()=>send('check')));
  if(s.status==='done')panel.append(anchor('Open permanent lesson',s.url));
  if(s.status==='error'&&!['publishing','generating','extracting'].includes(s.failed))panel.append(make('p','Paste the cited paper or select a full-text PDF above and choose Resolve source.'));
}
window.addEventListener('message', e=>{
  if(e.origin!==publicOrigin || e.source!==window.opener || e.data?.type!=='robot-intake') return;
  $('source').value=String(e.data.source||'');if(e.data.file instanceof File)setFile(e.data.file);
  e.source.postMessage({type:'robot-received'},publicOrigin);
  if(sessionOK)$('startBtn').focus();
});
safe(async()=>{
  setupDrop();$('startBtn').onclick=()=>safe(start);
  const hash=new URLSearchParams(location.hash.slice(1));const token=hash.get('login');
  if(token){history.replaceState(null,'',location.pathname);await api('/login',{token});}
  try{await api('/api/session');sessionOK=true;$('auth').textContent='Signed in on this computer.';$('start').hidden=false;}catch{ $('auth').textContent='Open the private login link printed by the owner console on this computer. Then return here and refresh.';return;}
  if(window.opener)window.opener.postMessage({type:'robot-ready'},publicOrigin);
  else if(sessionStorage.getItem('robot-job'))show(await api('/api/'+sessionStorage.getItem('robot-job')+'/state'));
});
