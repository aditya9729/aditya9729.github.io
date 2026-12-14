import {initialState,readState,writeState,storyKey,questionKey,markOpened,finishStory,setSavedStory,recordAnswer,saveConcept,reconcileVersions,dueConcepts,reviewConcept,readingOrder,readingDepth,setReadingDepth,isStoryComplete,routeProgress,resumeStory,STORAGE_KEY} from './learning.js?v=2';
import {practiceEntries,renderPracticeCard,renderPracticeSummary} from './practice.js?v=2';

const $=(selector,root=document)=>root.querySelector(selector);
const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const internalStory=(date,id,section='')=> /^\d{4}-\d{2}-\d{2}$/.test(date) && /^[a-z0-9-]+$/.test(id) ? `/news/editions/${date}/#story-${id}${/^[a-z0-9-]+$/.test(section)?`--${section}`:''}` : '/news/';
const safeURL=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'#';}catch{return '#';}};
const parseData=id=>{try{return JSON.parse(document.getElementById(id)?.textContent||'null');}catch{return null;}};
const edition=parseData('edition-data');
let archive=parseData('archive-data')||[];
let storage;
try{storage=window.localStorage;}catch{storage=null;}
let state=readState(storage);
const stories=new Map((edition?.stories||[]).map(s=>[s.id,s]));
const modeLabels={overview:'Overview',guided:'Guided',full:'Full edition'};
const motionBehavior=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
const dateLabel=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleDateString(undefined,{month:'short',day:'numeric'}):'Not scheduled';
function safeReturn(value){
  try{const url=new URL(value,location.origin);return url.origin===location.origin&&/^\/news\/(?:editions\/\d{4}-\d{2}-\d{2}\/)?$/.test(url.pathname)&&['#today','#topics','#saved','#review'].includes(url.hash)?url.pathname+url.hash:null;}catch{return null;}
}
const requestedReturn=safeReturn(new URLSearchParams(location.search).get('return'));
let currentView='today',currentStory=null,activeRegion='all',homeRegion='all';
let toastTimer,undoAction=null,storageWarning=false,scrollTimer;
let lastHash='#today',storyReturn={hash:requestedReturn||'#today',label:requestedReturn?.endsWith('#saved')?'Back to saved':requestedReturn?.endsWith('#review')?'Back to saved review':requestedReturn?.endsWith('#topics')?'Back to browse':'Back to edition'};
const viewScroll=new Map();
const retriedQuizzes=new Set();
let reviewMode='practice';
let reviewSession=[],reviewSeed=null,reviewRevealed=false;
let practiceIndex=0,practiceDone=false;
const practiceAnswers=new Map(),practiceFirst=new Map();
function collectionStory(date,id,section='',origin=currentView){
  const base=internalStory(date,id,section);
  if(!edition)return base;
  if(date===edition.date)return base.includes('#')?base.slice(base.indexOf('#')):base;
  const [path,hash]=base.split('#'),back=safeReturn(location.pathname+'#'+origin);
  return back?path+'?return='+encodeURIComponent(back)+'#'+hash:base;
}

function toast(message,undo=null) {
  const box=$('#toast');if(!box)return;
  box.replaceChildren(document.createTextNode(message));
  undoAction=undo;
  if(undo){const button=document.createElement('button');button.className='button-text';button.dataset.action='undo';button.textContent='Undo';box.append(button);}
  box.hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{box.hidden=true;undoAction=null;},undo?10000:5200);
}
function persist() {
  if(!writeState(storage,state)&&!storageWarning){storageWarning=true;toast('This browser cannot save your place. Reading and questions still work for this visit.');}
  updateProgress();
}
function routeOrder(){return edition?readingOrder(edition,state.mode):[];}
function isExpanded(story){return readingDepth(state,edition,story)==='full';}
function latestStoryVersion(story){
  return Math.max(story.version,Number(state.stories[storyKey(edition.date,story.id)]?.version)||0,...archive.filter(x=>x.date===edition.date).map(x=>Number(x.story_versions?.[story.id])||0));
}
function isStaleStory(story){return latestStoryVersion(story)>story.version;}
function updateStoryRevision(story,view){
  let notice=$('[data-revision-notice]',view);
  if(!notice){notice=document.createElement('p');notice.className='status-note';notice.dataset.revisionNotice='';$('.story-header',view).append(notice);}
  const stale=isStaleStory(story);notice.hidden=!stale;
  if(stale){const params=new URLSearchParams({revision:String(latestStoryVersion(story))});if(requestedReturn)params.set('return',requestedReturn);const url=`/news/editions/${edition.date}/?${params}#story-${story.id}`;notice.innerHTML=`This story has a newer published version. Questions from this older copy are paused. <a href="${esc(url)}">Read the updated story</a>.`;}
  return stale;
}
function setMode(mode,{clearPreferences=true}={}){
  if(!['overview','guided','full'].includes(mode))return;
  state.mode=mode;document.body.dataset.mode=mode;
  if(clearPreferences)for(const record of Object.values(state.stories)){delete record.readingDepth;delete record.readingDepthVersion;}
  $$('[data-depth]').forEach(b=>{const on=b.dataset.depth===mode;b.setAttribute('aria-pressed',String(on));b.classList.toggle('is-active',on);});
  const copy={overview:'Ten key points and the essential development in every story. Open a full explanation whenever you want.',guided:'A detailed lead from each region, with ten key points for every story. Questions are optional.',full:'Ten key points, then every explanation in full. Your reading position is saved as you go.'};
  if($('#depth-description'))$('#depth-description').textContent=copy[mode];
  if(currentStory)applyStoryDepth(stories.get(currentStory));
  persist();
}
function applyStoryDepth(story){
  if(!story)return;
  const view=document.getElementById(`story-${story.id}`);
  const show=isExpanded(story),stale=updateStoryRevision(story,view);
  $('.story-body',view).hidden=!show;
  $$('.quiz',view).forEach(q=>{q.hidden=!show||stale;$('.quiz-content',q).hidden=q.dataset.skipped==='true';$('.quiz-skipped',q).hidden=q.dataset.skipped!=='true';});
  $$('[data-reading-depth]',view).forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.readingDepth==='full')===show)));
  const note=$('[data-mode-note]',view);
  note.textContent=story.key_points?.length?'For the background behind these ten points, choose “Full explanation”.':'This is the brief. Choose “Full explanation” above whenever you want the background and detail.';
  note.hidden=show;
  $('[data-action="finish-story"]',view).textContent=show?'Mark read & continue':'Mark brief read & continue';
  updateRouteControls(view);
}
function compactControlLabel(control,label,shortLabel){
  control.setAttribute('aria-label',label);
  control.innerHTML=`<span class="desktop-label" aria-hidden="true">${esc(label)}</span><span class="mobile-label" aria-hidden="true">${esc(shortLabel)}</span>`;
}
function updateRouteControls(view){
  if(!currentStory||!edition)return;
  const order=routeOrder(),index=order.findIndex(s=>s.id===currentStory),next=order[index+1];
  $('[data-route-position]',view).textContent=`${modeLabels[state.mode]} · ${index+1} of ${order.length}`;
  const back=$('[data-return-link]',view);back.href=storyReturn.hash;compactControlLabel(back,storyReturn.label,'Back');
  const previous=$('[data-action="previous-story"]',view);previous.disabled=index<=0;compactControlLabel(previous,'Previous story','Prev');
  $$('[data-action="next-story"]',view).forEach(b=>{compactControlLabel(b,next?'Next story':'Finish route',next?'Next':'Finish');if(b.tagName==='A')b.href=next?`#story-${next.id}`:'#finish';});
  $('[data-next-story-label]',view).textContent=next?`Up next: ${next.headline}`:'You’re at the end of this route. You can revisit any story.';
  const p=routeProgress(state,edition);
  $('[data-route-summary]',view).textContent=`${p.complete} of ${p.total} complete at your chosen depth. ${p.full} full reads · ${p.overview} briefs.`;
}
function updateProgress(){
  document.body.dataset.fontSize=state.fontSize;
  $$('[data-action="font-size"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.size===state.fontSize)));
  const due=dueConcepts(state,new Date(),10000).length;
  $$('[data-review-count]').forEach(b=>{b.textContent=String(due);b.hidden=due===0;});
  if($('#review-nudge-text'))$('#review-nudge-text').textContent=due?`${due} saved idea${due===1?' is':'s are'} ready to revisit. Or try the questions from this edition.`:`Try ${practiceEntries(edition).length} short questions from this edition. Every answer comes with an explanation.`;
  if(!edition)return;
  const p=routeProgress(state,edition);
  if($('#reading-progress-label'))$('#reading-progress-label').textContent=p.opened?`${p.complete} of ${p.total} complete · ${p.full} full reads · ${p.overview} briefs`:'Your progress is saved on this device.';
  if($('#reading-progress-fill'))$('#reading-progress-fill').style.width=`${p.complete/p.total*100}%`;
  $$('.progress-track[role="progressbar"]').forEach(el=>el.setAttribute('aria-valuenow',String(p.complete)));
  $$('[data-action="save-story"]').forEach(button=>{
    const s=stories.get(button.dataset.id),saved=Boolean(state.stories[storyKey(edition.date,button.dataset.id)]?.saved);
    button.setAttribute('aria-pressed',String(saved));button.textContent=saved?'Saved':'Save story';
    if(s)button.setAttribute('aria-label',`${saved?'Remove saved story':'Save story'}: ${s.headline}`);
  });
  $$('[data-card-status]').forEach(el=>{const r=state.stories[storyKey(edition.date,el.dataset.cardStatus)];el.textContent=r?.needsUpdate?'Updated since you read':r?.finishedAt?(r.depth==='full'?'Read in full':'Brief read'):r?.openedAt?'Opened':'';});
  const start=$('[data-action="start-edition"]'),target=resumeStory(state,edition);
  if(start&&target){start.href=`#story-${target.id}`;start.textContent=p.complete===p.total?'Read again':p.opened?'Continue reading':'Start my edition';$('#resume-story-title').textContent=p.opened?target.headline:'';}
  if(currentStory)updateRouteControls(document.getElementById(`story-${currentStory}`));
}
function focusElement(element,{scroll=false}={}){
  if(!element)return;if(!element.matches('a[href],button,input,select,textarea,summary,[tabindex]'))element.setAttribute('tabindex','-1');element.focus({preventScroll:true});
  if(scroll)element.scrollIntoView({block:'nearest',behavior:motionBehavior()});
}
function focusHeading(container){focusElement($('h1,h2,h3',container));}
function capturePosition(){
  viewScroll.set(currentView,window.scrollY);
  if(currentStory){const r=state.stories[storyKey(edition.date,currentStory)];if(r){r.scrollY=window.scrollY;writeState(storage,state);}}
}
function navigate(hash,{replace=false}={}){
  capturePosition();
  if(location.hash!==hash){history[replace?'replaceState':'pushState'](null,'',hash);}
  showRoute(false);
}
function showRoute(initial=false){
  let hash;try{hash=decodeURIComponent(location.hash.slice(1)||(edition?'today':'archive'));}catch{hash=edition?'today':'archive';}
  let target=document.getElementById(hash),view=target?.closest('[data-view]');
  if(!view){
    if(!edition&&['today','topics','review','saved','finish'].includes(hash)){location.assign(`/news/#${hash}`);return;}
    if(hash==='archive'&&edition){location.assign('/news/archive/');return;}
    view=document.getElementById(edition?'today':'archive');target=view;
  }
  const previousView=currentView,previousStory=currentStory;
  if(!initial&&view.dataset.storyId&&previousView!=='story'){
    const labels={topics:'Back to browse',saved:'Back to saved',review:'Back to practice',today:'Back to edition',finish:'Back to your route'};
    storyReturn={hash:lastHash,label:previousView==='review'&&reviewMode==='saved'?'Back to saved review':labels[previousView]||'Back to edition'};
  }
  currentView=view.dataset.view;currentStory=view.dataset.storyId||null;
  document.body.dataset.activeView=currentView;
  $$('[data-view]').forEach(v=>v.hidden=v!==view);
  $$('[data-nav]').forEach(n=>{const active=n.dataset.nav===currentView||(currentView==='story'&&n.dataset.nav==='today');n.classList.toggle('is-active',active);if(active)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});
  if(currentStory){
    const story=stories.get(currentStory);
    if(!isStaleStory(story))markOpened(state,edition,story);
    if(target!==view&&(target.closest('.story-body')||target.closest('.quiz')))setReadingDepth(state,edition,story,'full');
    applyStoryDepth(story);restoreQuiz(view,story);persist();
    document.title=`${story.headline} — Context`;
  }else{
    document.title=currentView==='today'?`Context — ${edition.title}`:`${({topics:'Browse',review:'Practice',saved:'Saved',archive:'Archive',about:'About',finish:'Your edition'})[currentView]||'Context'} — Context`;
    if(currentView==='review')renderReviewView(previousView!=='review'&&!(previousView==='story'&&storyReturn.hash==='#review'&&reviewSession.length));
    if(currentView==='saved')renderSaved();
    if(currentView==='finish')renderCompletion();
  }
  for(let parent=target?.parentElement;parent&&parent!==view;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;
  lastHash=`#${view.id}`;
  if(target!==view){requestAnimationFrame(()=>{target.scrollIntoView({block:'start',behavior:'instant'});focusHeading(target);updateReaderPosition();});}
  else if(previousStory!==currentStory||currentView!=='story'||initial){
    const scroll=currentStory?Math.max(0,Number(state.stories[storyKey(edition.date,currentStory)]?.scrollY)||0):(viewScroll.get(currentView)||0);
    requestAnimationFrame(()=>{window.scrollTo({top:scroll,behavior:'instant'});if(!initial)focusHeading(view);updateReaderPosition();});
  }
}
function nextStory(mark=false,direction=1){
  if(!currentStory)return;
  const story=stories.get(currentStory);
  if(mark){if(isStaleStory(story)){toast('Open the updated story before marking it read.');return;}finishStory(state,edition,story,readingDepth(state,edition,story));persist();}
  const route=routeOrder(),index=route.findIndex(s=>s.id===currentStory)+direction;
  if(index<0)return;navigate(index<route.length?`#story-${route[index].id}`:'#finish');
}
function setLocalDepth(depth){
  const s=stories.get(currentStory);if(!s)return;
  setReadingDepth(state,edition,s,depth);applyStoryDepth(s);persist();
  if(depth==='full')focusElement($('.story-body h2',document.getElementById(`story-${s.id}`)),{scroll:true});
  else {const view=document.getElementById(`story-${s.id}`);focusElement($('.key-points h2',view)||$('.story-summary-box',view),{scroll:true});}
  updateReaderPosition();
}
function feedbackMarkup(q,choice){
  const title=choice==='unsure'?'Here is the key distinction.':choice===q.answer?'That follows from the evidence.':'There is a useful distinction here.';
  return `<p class="feedback-label ${choice===q.answer?'is-correct':choice==='unsure'?'':'is-incorrect'}">${title}</p><p><strong>Supported answer: ${esc(q.options[q.answer])}</strong></p><p>${esc(q.explanation)}</p>${Number.isInteger(choice)?`<p class="option-explanation">${esc(q.option_explanations[choice])}</p>`:''}`;
}
function showFeedback(container,story,q,choice){
  $$('.quiz-option',container).forEach((b,i)=>{b.disabled=true;b.classList.toggle('is-selected',i===choice);b.classList.toggle('is-correct',i===q.answer);b.classList.toggle('is-incorrect',i===choice&&i!==q.answer);b.setAttribute('aria-pressed',String(i===choice));});
  $('.unsure-button',container).disabled=true;
  const refs=story.sources.filter(s=>q.source_ids.includes(s.id)).map(s=>`<a href="${esc(safeURL(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.publisher)}</a>`).join(' · ');
  const feedback=$('.quiz-feedback',container);feedback.innerHTML=feedbackMarkup(q,choice)+`<p class="small-label">Based on ${refs}</p>`;feedback.hidden=false;
  $('.quiz-followup',container).hidden=false;
  const save=$('[data-action="save-concept"]',container);
  if(save){const saved=Boolean(state.concepts[questionKey(edition.date,story,q)]);save.textContent=saved?'Concept saved':'Remember this concept';save.disabled=saved;}
}
function resetQuiz(box){
  $('.quiz-feedback',box).hidden=true;$('.quiz-followup',box).hidden=true;
  $$('.quiz-option',box).forEach(b=>{b.disabled=false;b.classList.remove('is-selected','is-correct','is-incorrect');b.setAttribute('aria-pressed','false');});
  $('.unsure-button',box).disabled=false;
}
function restoreQuiz(view,story){
  for(const q of story.questions||[]){
    const key=questionKey(edition.date,story,q),answer=state.answers[key],box=$(`[data-question-id="${q.id}"]`,view);
    if(box&&answer&&!retriedQuizzes.has(key))showFeedback(box,story,q,answer.choice);
  }
}
function currentPracticeEntries(){return practiceEntries(edition).filter(entry=>!isStaleStory(entry.story));}
function renderPracticePanel({focus=false}={}){
  const container=$('#practice-content'),entries=currentPracticeEntries();if(!container)return;
  if(!entries.length){container.innerHTML='<div class="empty-state"><h2>No questions available in this edition.</h2><p>Every story and its sources are still available to read.</p><a class="button" href="#today">Read the edition</a></div>';return;}
  practiceIndex=Math.min(practiceIndex,entries.length-1);
  if(practiceDone){
    const answered=entries.filter(x=>practiceFirst.has(x.key)),correct=answered.filter(x=>practiceFirst.get(x.key)===x.question.answer).length;
    container.innerHTML=renderPracticeSummary({answered:answered.length,total:entries.length,correct});
  }else{
    const entry=entries[practiceIndex];
    container.innerHTML=renderPracticeCard({entry,index:practiceIndex,total:entries.length,answer:practiceAnswers.get(entry.key)||null,conceptSaved:Boolean(state.concepts[entry.key])});
  }
  if(focus)focusElement($('#practice-prompt,#practice-summary-title',container),{scroll:true});
}
function renderReviewView(reset=false){
  if(!edition)return;
  $$('[data-review-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.reviewMode===reviewMode)));
  $('#practice-content').hidden=reviewMode!=='practice';$('#review-content').hidden=reviewMode!=='saved';
  if(reviewMode==='practice')renderPracticePanel();else renderSavedReview(reset);
}
function renderSavedReview(reset=false){
  const container=$('#review-content');if(!container)return;
  if(reset){reviewSession=reviewSeed||dueConcepts(state).map(c=>c.key);reviewSeed=null;}
  reviewSession=reviewSession.filter(k=>state.concepts[k]&&!state.concepts[k].invalidated);
  reviewRevealed=false;
  const active=reviewSession[0]&&state.concepts[reviewSession[0]];
  if(!active){
    const valid=Object.values(state.concepts).filter(c=>!c.invalidated),due=dueConcepts(state,new Date(),10000);
    const next=valid.filter(c=>Date.parse(c.dueAt)>Date.now()).sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt))[0];
    container.innerHTML=`<div class="empty-state"><p class="eyebrow">${due.length?'ONE SMALL SESSION COMPLETE':'SAVED REVIEW'}</p><h2>${due.length?'Keep going, or take a break.':valid.length?'You’re caught up.':'Your next good idea starts here.'}</h2><p>${due.length?`${due.length} more saved idea${due.length===1?' is':'s are'} ready whenever you are.`:valid.length?`No saved concepts are due right now.${next?` Your next revisit is ${esc(dateLabel(next.dueAt))}.`:''}`:'Try a question from this edition, then save a useful concept. It will be ready to revisit the next day.'}</p><div class="hero-actions">${due.length?'<button class="button" data-action="review-more">Review up to three more</button>':''}<button class="${due.length?'button-secondary':'button'}" data-action="review-mode" data-review-mode="practice">Practice this edition</button>${valid.length?'<a class="button-text" href="#saved">Browse saved ideas</a>':''}</div></div>`;
    return;
  }
  container.innerHTML=`<article class="review-card" data-review-key="${esc(active.key)}"><p class="eyebrow">${reviewSession.length} LEFT IN THIS SESSION</p><p class="review-concept-title">${esc(active.title)}</p><h2 tabindex="-1">${esc(active.question)}</h2><p class="review-hint">Try putting it into your own words before revealing the explanation.</p><button class="button" data-action="reveal-concept">Reveal explanation</button><div id="review-answer" tabindex="-1" hidden><h3>The idea to remember</h3><p>${esc(active.answer)}</p><p><a data-return-origin="review" href="${collectionStory(active.editionDate,active.storyId,active.sectionId)}">Read the source story</a> · ${esc(active.editionDate)}</p><div class="review-rating"><p>When would you like another look?</p><button class="button-secondary" data-action="rate-concept" data-rating="again">Tomorrow</button><button class="button" data-action="rate-concept" data-rating="remembered">In a week</button></div></div><button class="button-text" data-action="skip-review">Skip for now</button></article>`;
}
function renderSaved(){
  const container=$('#saved-content');if(!container)return;
  const saved=Object.entries(state.stories).filter(([,s])=>s.saved).sort((a,b)=>String(b[1].lastOpenedAt||'').localeCompare(String(a[1].lastOpenedAt||'')));
  const cards=Object.values(state.concepts).filter(c=>c.title&&c.question);
  const list=saved.map(([key,s])=>`<article class="archive-entry"><p class="eyebrow">${esc(s.region||'Story')} · ${esc(s.date)}</p><h3><a data-return-origin="saved" href="${collectionStory(s.date,s.id)}">${esc(s.title)}</a></h3>${s.needsUpdate?'<p class="status-note">Updated since you last read it.</p>':''}<button class="button-text" data-action="remove-saved" data-key="${esc(key)}" aria-label="Remove saved story: ${esc(s.title)}">Remove</button></article>`).join('');
  const groups=[['Ready to revisit',cards.filter(c=>!c.invalidated&&Date.parse(c.dueAt)<=Date.now())],['Scheduled',cards.filter(c=>!c.invalidated&&!(Date.parse(c.dueAt)<=Date.now()))],['Updated source stories',cards.filter(c=>c.invalidated)]];
  const concepts=groups.filter(([,items])=>items.length).map(([title,items])=>`<section class="saved-concept-group"><h3>${title}</h3><div class="saved-concepts">${items.map(c=>`<article class="concept-card"><div class="concept-heading"><h4>${esc(c.title)}</h4><button class="button-text" data-action="remove-concept" data-key="${esc(c.key)}" aria-label="Remove concept: ${esc(c.title)}">Remove</button></div>${c.invalidated?`<p class="status-note">${esc(c.invalidatedReason||'The source story was updated. Read its current version before reviewing this concept.')}</p>`:`<details><summary>${esc(c.question)}</summary><p>${esc(c.answer)}</p></details><p class="small-label">${Date.parse(c.dueAt)<=Date.now()?'Ready now':`Next revisit ${esc(dateLabel(c.dueAt))}`}</p><button class="button-secondary" data-action="review-this" data-key="${esc(c.key)}">Review this idea</button>`}<a class="text-link" data-return-origin="saved" href="${collectionStory(c.editionDate,c.storyId,c.sectionId)}">Source story</a></article>`).join('')}</div></section>`).join('');
  container.innerHTML=`<section><div class="section-heading"><h2>Saved stories</h2><span>${saved.length}</span></div>${list||'<div class="empty-state"><p>Keep a story close by using its Save button.</p><a class="text-link" href="#topics">Find a story to read</a></div>'}</section><section><div class="section-heading"><h2>Ideas to remember</h2><span>${cards.length}</span></div>${concepts||'<div class="empty-state"><p>Save a concept after any practice question to build your own review collection.</p><a class="button-secondary" href="#review" data-action="open-practice">Try a question</a></div>'}</section>`;
}
function renderCompletion(){
  if(!edition)return;const p=routeProgress(state,edition);
  $('#completion-summary').textContent=`You’ve reached the end of this route. ${p.complete} of ${p.total} stories are complete at your chosen depth: ${p.full} full reads and ${p.overview} briefs. You can return to any story whenever you like.`;
  $('#completion-regions').innerHTML=Object.entries({world:'World',us:'U.S.',india:'India'}).map(([region,label])=>{const items=edition.stories.filter(s=>s.region===region),complete=items.filter(s=>isStoryComplete(state,edition,s)).length;return `<div><strong>${label}</strong><span>${complete} of ${items.length} complete</span></div>`;}).join('');
  const count=Object.values(state.concepts).filter(c=>c.editionDate===edition.date&&!c.invalidated).length;
  $('#completion-recall').textContent=count?`${count} idea${count===1?'':'s'} saved for another thought.`:'A short practice round can help you find an idea worth remembering.';
}
function filterStories(){
  const query=($('#story-search')?.value||'').trim().toLocaleLowerCase();let count=0;
  $$('#topic-results [data-card-story]').forEach(card=>{const s=stories.get(card.dataset.cardStory);const text=[s.headline,s.topic,s.dek,s.summary,...(s.key_points||[]).flatMap(x=>[x.title,x.text]),...s.sections.flatMap(x=>x.paragraphs)].join(' ').toLocaleLowerCase();const visible=(activeRegion==='all'||s.region===activeRegion)&&text.includes(query);card.hidden=!visible;if(visible)count++;});
  $('#search-results-label').textContent=`${count} stor${count===1?'y':'ies'}${activeRegion==='all'?'':` in ${({world:'World',us:'the U.S.',india:'India'})[activeRegion]}`}`;
  $('#search-empty').hidden=count>0;
  $$('[data-action="filter-region"]').forEach(b=>{const on=b.dataset.region===activeRegion;b.setAttribute('aria-pressed',String(on));b.classList.toggle('is-active',on);});
}
function filterHome(){
  let total=0,support=0;
  $$('#today [data-card-story]').forEach(card=>{const on=homeRegion==='all'||card.dataset.cardRegion===homeRegion;card.hidden=!on;if(on){total++;if(card.closest('.edition-list'))support++;}});
  $('#home-results-label').textContent=homeRegion==='all'?'':`${total} stories`;
  $('#home-empty').hidden=support>0;
  $('#today .lead-grid').dataset.filtered=String(homeRegion!=='all');
  $$('[data-action="home-region"]').forEach(b=>{const on=b.dataset.region===homeRegion;b.setAttribute('aria-pressed',String(on));b.classList.toggle('is-active',on);});
}
function updateReaderPosition(){
  if(!currentStory)return;
  const view=document.getElementById(`story-${currentStory}`),main=$('.article-main',view),bar=$('.reader-progress',view);
  const start=main.getBoundingClientRect().top+window.scrollY;
  const length=Math.max(1,main.scrollHeight-window.innerHeight+120);
  const percent=Math.round(Math.max(0,Math.min(1,(window.scrollY-start+120)/length))*100);
  $('[data-reader-progress]',view).style.width=`${percent}%`;bar.setAttribute('aria-valuenow',String(percent));
}
function updateFreshness(){
  if(!edition)return;
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const newer=archive.find(x=>x.date>edition.date),box=$('#edition-freshness');
  box.hidden=!(newer||edition.date<date);
  if(newer)box.innerHTML=`An edition from ${esc(newer.date)} is available. <a href="/news/">Read the latest edition</a>.`;
  else if(edition.date<date)box.textContent=`Latest available edition · ${dateLabel(`${edition.date}T12:00:00`)}. See the reporting cutoff above.`;
}
async function share(id=null){
  const s=id&&stories.get(id),url=`https://aditya9729.github.io${s?internalStory(edition.date,s.id):edition?`/news/editions/${edition.date}/`:'/news/'}`;
  const title=s?s.headline:edition?`Context — ${edition.title}`:'Context';
  try{if(navigator.share){await navigator.share({title,url});return;}}catch(error){if(error.name==='AbortError')return;}
  try{await navigator.clipboard.writeText(url);toast('Link copied. Share a little context.');}catch{toast(`Share this link: ${url}`);}
}
document.addEventListener('click',async event=>{
  const control=event.target.closest('[data-action]');
  if(control?.tagName==='A'&&(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey))return;
  if(!control){
    const anchor=event.target.closest('a[href]');if(!anchor||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||anchor.target==='_blank')return;
    const url=new URL(anchor.href,location.href);
    if(anchor.dataset.returnOrigin==='review'&&url.pathname!==location.pathname){try{sessionStorage.setItem('context:review-return:v2',JSON.stringify({url:location.pathname+'#review',mode:reviewMode,queue:reviewSession,at:Date.now()}));}catch{}}
    if(url.origin===location.origin&&url.search===location.search&&url.hash&&(url.pathname===location.pathname||(edition&&url.pathname===`/news/editions/${edition.date}/`))&&document.getElementById(url.hash.slice(1))){event.preventDefault();navigate(url.hash);}
    return;
  }
  const action=control.dataset.action;
  if(control.tagName==='A')event.preventDefault();
  if(action==='undo'){const undo=undoAction;if(undo){clearTimeout(toastTimer);undoAction=null;undo();$('#toast').hidden=true;}return;}
  if(action==='set-depth')setMode(control.dataset.depth);
  if(action==='story-depth')setLocalDepth(control.dataset.readingDepth);
  if(action==='start-edition')navigate(control.getAttribute('href'));
  if(action==='browse-stories')navigate('#edition-stories');
  if(action==='open-full'){setMode('full');navigate('#today');}
  if(action==='read-explanation'){const s=stories.get(control.dataset.id);if(s){setReadingDepth(state,edition,s,'full');persist();navigate(`#story-${s.id}`);}}
  if(action==='finish-story')nextStory(true);
  if(action==='next-story')nextStory(false);
  if(action==='previous-story')nextStory(false,-1);
  if(action==='font-size'){state.fontSize=control.dataset.size;persist();updateReaderPosition();}
  if(action==='save-story'){const s=stories.get(control.dataset.id);if(!s)return;const record=setSavedStory(state,edition,s);persist();toast(record.saved?'Story saved for later.':'Story removed from saved.');}
  if(action==='share-story')await share(control.dataset.id);
  if(action==='share-edition')await share();
  if(action==='answer'){
    const box=control.closest('[data-question-id]'),s=stories.get(box.dataset.quizStory),q=s.questions.find(q=>q.id===box.dataset.questionId);
    const choice=control.dataset.answer==='unsure'?'unsure':Number(control.dataset.answer);
    if(q.version!==s.version||isStaleStory(s))return;
    retriedQuizzes.delete(questionKey(edition.date,s,q));recordAnswer(state,edition,s,q,choice);persist();showFeedback(box,s,q,choice);focusElement($('.quiz-feedback',box),{scroll:true});
  }
  if(['skip-quiz','show-quiz','retry-quiz'].includes(action)){
    const box=control.closest('.quiz'),s=stories.get(box.dataset.quizStory),q=s.questions.find(q=>q.id===box.dataset.questionId);
    if(action==='skip-quiz'){box.dataset.skipped='true';$('.quiz-content',box).hidden=true;$('.quiz-skipped',box).hidden=false;focusElement($('[data-action="show-quiz"]',box),{scroll:true});}
    else{delete box.dataset.skipped;$('.quiz-content',box).hidden=false;$('.quiz-skipped',box).hidden=true;if(action==='retry-quiz'){retriedQuizzes.add(questionKey(edition.date,s,q));resetQuiz(box);}focusElement($('h3',box),{scroll:true});}
  }
  if(action==='save-concept'){const s=stories.get(control.dataset.story);if(isStaleStory(s))return;const q=s.questions.find(q=>q.id===control.dataset.question),card=saveConcept(state,edition,s,q);persist();if(card){control.textContent='Concept saved';control.disabled=true;toast('Saved. Your first revisit will be ready tomorrow.');}}
  if(action==='open-practice'){reviewMode='practice';navigate('#review');}
  if(action==='review-mode'){reviewMode=control.dataset.reviewMode;renderReviewView(true);focusHeading($(reviewMode==='practice'?'#practice-content':'#review-content'));}
  if(action.startsWith('practice-')){
    const entries=currentPracticeEntries();
    if(action==='practice-restart'){practiceIndex=0;practiceDone=false;practiceAnswers.clear();practiceFirst.clear();renderPracticePanel({focus:true});return;}
    const displayedKey=control.closest('[data-practice-key]')?.dataset.practiceKey;
    const entry=entries.find(x=>x.key===displayedKey);
    if(!entry){renderPracticePanel({focus:true});toast('The available questions changed after a source update. Please read the current question.');return;}
    practiceIndex=entries.findIndex(x=>x.key===entry.key);
    if(action==='practice-answer'){
      if(practiceAnswers.has(entry.key))return;
      const choice=control.dataset.answer==='unsure'?'unsure':Number(control.dataset.answer);
      practiceAnswers.set(entry.key,{choice});if(!practiceFirst.has(entry.key))practiceFirst.set(entry.key,choice);
      recordAnswer(state,edition,entry.story,entry.question,choice);persist();renderPracticePanel();focusElement($('#practice-feedback'),{scroll:true});
    }
    if(action==='practice-retry'){practiceAnswers.delete(entry.key);renderPracticePanel({focus:true});}
    if(action==='practice-next'){if(practiceIndex+1>=entries.length)practiceDone=true;else practiceIndex++;renderPracticePanel({focus:true});}
    if(action==='practice-prev'){practiceIndex=Math.max(0,practiceIndex-1);practiceDone=false;renderPracticePanel({focus:true});}
    if(action==='practice-save-concept'){saveConcept(state,edition,entry.story,entry.question);persist();renderPracticePanel();focusElement($('#practice-feedback'));toast('Concept saved. Revisit it tomorrow from Saved review.');}
  }
  if(action==='review-more'){renderSavedReview(true);focusHeading($('#review-content'));}
  if(action==='review-this'){reviewMode='saved';reviewSeed=[control.dataset.key];navigate('#review');}
  if(action==='reveal-concept'){reviewRevealed=true;$('#review-answer').hidden=false;control.hidden=true;focusElement($('#review-answer'),{scroll:true});}
  if(action==='rate-concept'&&reviewRevealed){reviewConcept(state,reviewSession[0],control.dataset.rating);reviewSession.shift();persist();renderSavedReview();focusHeading($('#review-content'));}
  if(action==='skip-review'){reviewSession.shift();renderSavedReview();focusHeading($('#review-content'));}
  if(action==='remove-saved'){
    const key=control.dataset.key,record=state.stories[key];if(!record)return;record.saved=false;persist();renderSaved();focusHeading($('#saved'));
    toast('Removed from saved stories.',()=>{if(state.stories[key])state.stories[key].saved=true;persist();if(currentView==='saved'){renderSaved();focusHeading($('#saved'));}});
  }
  if(action==='remove-concept'){
    const key=control.dataset.key,card=state.concepts[key];if(!card)return;delete state.concepts[key];persist();renderSaved();focusHeading($('#saved'));
    toast('Concept removed.',()=>{if(!state.concepts[key])state.concepts[key]=card;reconcileVersions(state,archive);persist();if(currentView==='saved'){renderSaved();focusHeading($('#saved'));}});
  }
  if(action==='filter-region'){activeRegion=control.dataset.region;filterStories();}
  if(action==='clear-search'){activeRegion='all';$('#story-search').value='';filterStories();$('#story-search').focus();}
  if(action==='home-region'){homeRegion=control.dataset.region;filterHome();}
  if(action==='explainer-tab'){
    const widget=control.closest('[data-explainer]');$$('[role="tab"]',widget).forEach(t=>{const active=t===control;t.setAttribute('aria-selected',String(active));t.tabIndex=active?0:-1;});$$('[role="tabpanel"]',widget).forEach(p=>p.hidden=p.id!==control.dataset.panel);
  }
  if(action==='export-progress'){const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`context-reading-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),500);toast('Your reading data has been exported.');}
  if(action==='reset-progress'){control.dataset.action='confirm-reset';control.textContent='Confirm: clear saved stories and review history';setTimeout(()=>{if(control.dataset.action==='confirm-reset'){control.dataset.action='reset-progress';control.textContent='Clear my reading data';}},8000);}
  if(action==='confirm-reset'){
    state=initialState();retriedQuizzes.clear();practiceAnswers.clear();practiceFirst.clear();practiceIndex=0;practiceDone=false;reviewSession=[];reviewSeed=null;reviewMode='practice';
    try{storage?.removeItem(STORAGE_KEY);}catch{}
    $$('.quiz').forEach(q=>{delete q.dataset.skipped;resetQuiz(q);});setMode('guided');
    control.dataset.action='reset-progress';control.textContent='Clear my reading data';toast('Reading data cleared from this browser.');
  }
});
document.addEventListener('keydown',event=>{
  if(!event.target.matches('[role="tab"]')||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();const tabs=$$('[role="tab"]',event.target.closest('[role="tablist"]'));let index=tabs.indexOf(event.target);
  index=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[index].click();tabs[index].focus();
});
$('#story-search')?.addEventListener('input',filterStories);
$('#archive-search')?.addEventListener('input',event=>{const query=event.target.value.toLocaleLowerCase();let count=0;$$('[data-archive-entry]').forEach(x=>{x.hidden=!x.textContent.toLocaleLowerCase().includes(query);if(!x.hidden)count++;});$('#archive-empty').hidden=count>0;});
window.addEventListener('scroll',()=>{updateReaderPosition();clearTimeout(scrollTimer);scrollTimer=setTimeout(capturePosition,180);},{passive:true});
window.addEventListener('hashchange',()=>showRoute(false));
window.addEventListener('popstate',()=>showRoute(false));
window.addEventListener('pagehide',()=>{capturePosition();writeState(storage,state);});
function init(){
  try{const pending=JSON.parse(sessionStorage.getItem('context:review-return:v2')||'null');if(pending&&pending.url===location.pathname+location.hash&&pending.mode==='saved'&&Date.now()-pending.at<1800000&&Array.isArray(pending.queue)){reviewMode='saved';reviewSeed=pending.queue.filter(k=>typeof k==='string'&&k.length<240);sessionStorage.removeItem('context:review-return:v2');}}catch{}
  document.body.classList.add('enhanced');
  $$('[data-explainer]').forEach(w=>$$('[role="tabpanel"]',w).forEach((p,i)=>p.hidden=i!==0));
  reconcileVersions(state,archive);setMode(state.mode,{clearPreferences:false});showRoute(true);updateFreshness();
  fetch('/news/archive.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{
    const list=Array.isArray(data)?data:Array.isArray(data?.editions)?data.editions:null;
    if(list){
      archive=list;
      if(reconcileVersions(state,list)){persist();if(currentView==='saved')renderSaved();}
      if(currentView==='review')renderReviewView(false);
      if(currentStory)applyStoryDepth(stories.get(currentStory));
      updateFreshness();
    }
  }).catch(()=>{});
}
try{init();}catch(error){
  document.body.classList.remove('enhanced');$$('[data-view],.story-body,[role="tabpanel"]').forEach(x=>x.hidden=false);
  const status=document.createElement('p');status.className='status-note';status.textContent='The interactive reader could not start. The complete edition and sources are available below.';$('#main').prepend(status);
  console.error('Context reader initialization failed',error);
}
