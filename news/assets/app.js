import {initialState,readState,writeState,storyKey,questionKey,markOpened,finishStory,setSavedStory,recordAnswer,saveConcept,reconcileVersions,dueConcepts,reviewConcept,editionProgress,leadStoryIds,readingOrder,STORAGE_KEY} from './learning.js';

const $=(selector,root=document)=>root.querySelector(selector);
const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const internalStory=(date,id,section='')=> /^\d{4}-\d{2}-\d{2}$/.test(date) && /^[a-z0-9-]+$/.test(id) ? `/news/editions/${date}/#story-${id}${/^[a-z0-9-]+$/.test(section)?`--${section}`:''}` : '/news/';
const safeURL=value=>{try {const u=new URL(value);return u.protocol==='https:'?u.href:'#';}catch{return '#';}};
const parseData=id=>{try{return JSON.parse(document.getElementById(id)?.textContent || 'null');}catch{return null;}};
const edition=parseData('edition-data');
let archive=parseData('archive-data') || [];
let storage;
try {storage=window.localStorage;} catch {storage=null;}
let state=readState(storage);
const stories=new Map((edition?.stories || []).map(s=>[s.id,s]));
const leadIds=new Set(edition?leadStoryIds(edition):[]);
const motionBehavior=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
let currentView='today';
let currentStory=null;
let activeRegion='all';
let expanded=new Set();
let toastTimer;
let storageWarning=false;
let reviewSession=[];
let reviewRevealed=false;

function toast(message) {
  const box=$('#toast');
  if(!box)return;
  box.textContent=message;box.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{box.hidden=true;},5200);
}

function persist() {
  const saved=writeState(storage,state);
  if(!saved && !storageWarning) {storageWarning=true;toast('This browser cannot save your place. Reading and quizzes still work for this visit.');}
  updateProgress();
}

function routeOrder() {
  return edition?readingOrder(edition,state.mode):[];
}

function isExpanded(story) {
  return state.mode==='full' || (state.mode==='guided' && leadIds.has(story.id)) || expanded.has(story.id);
}

function latestStoryVersion(story) {
  return Math.max(story.version,Number(state.stories[storyKey(edition.date,story.id)]?.version)||0,...archive.filter(x=>x.date===edition.date).map(x=>Number(x.story_versions?.[story.id])||0));
}

function isStaleStory(story) { return latestStoryVersion(story)>story.version; }

function updateStoryRevision(story,view) {
  let notice=$('[data-revision-notice]',view);
  if(!notice){notice=document.createElement('p');notice.className='status-note';notice.dataset.revisionNotice='';$('.story-header',view).append(notice);}
  const stale=isStaleStory(story);notice.hidden=!stale;
  if(stale){const url=`/news/editions/${edition.date}/?revision=${latestStoryVersion(story)}#story-${story.id}`;notice.innerHTML=`This story has a newer published version. Questions from this older copy are paused. <a href="${url}">Read the updated story</a>.`;}
  return stale;
}

function setMode(mode) {
  if(!['overview','guided','full'].includes(mode))return;
  state.mode=mode;document.body.dataset.mode=mode;
  $$('[data-depth]').forEach(b=>{const yes=b.dataset.depth===mode;b.setAttribute('aria-pressed',String(yes));b.classList.toggle('is-active',yes);});
  const copy={overview:'The essential development in every story. Open a full explanation whenever you want.',guided:'A detailed lead from each region, the rest in brief, and optional recall.',full:'Every story, fully explained. Take your time; your reading position stays here.'};
  if($('#depth-description'))$('#depth-description').textContent=copy[mode];
  if(currentStory)applyStoryDepth(stories.get(currentStory));
  persist();
}

function applyStoryDepth(story) {
  if(!story)return;
  const view=document.getElementById(`story-${story.id}`);
  const show=isExpanded(story);
  const stale=updateStoryRevision(story,view);
  $('.story-body',view).hidden=!show;
  $$('.quiz',view).forEach(q=>{q.hidden=!show || stale || q.dataset.skipped==='true';});
  const note=$('[data-mode-note]',view);
  note.replaceChildren();
  if(!show) {
    const p=document.createElement('span');p.textContent=state.mode==='overview'?'You’re reading the overview. ':'This supporting story is brief in Guided edition. ';
    const b=document.createElement('button');b.className='button-text';b.dataset.action='expand-story';b.textContent='Open the full explanation';
    note.append(p,b);
  }
  note.hidden=show;
  const finish=$('[data-action="finish-story"]',view);
  finish.textContent=show?'Mark read & continue':'Mark overview read & continue';
}

function updateProgress() {
  document.body.dataset.fontSize=state.fontSize;
  $$('[data-action="font-size"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.size===state.fontSize)));
  const due=dueConcepts(state,new Date(),10000).length;
  $$('[data-review-count]').forEach(b=>{b.textContent=String(due);b.hidden=due===0;});
  if($('#review-nudge-text'))$('#review-nudge-text').textContent=due?`${due} saved concept${due===1?'':'s'} ready for another thought.`:'Save an idea today. Give it another thought tomorrow.';
  if(!edition)return;
  const p=editionProgress(state,edition);
  if($('#reading-progress-label'))$('#reading-progress-label').textContent=p.opened?`${p.opened} of ${p.total} stories opened · ${p.full} read in full`:'Your place is saved as you read.';
  if($('#reading-progress-fill'))$('#reading-progress-fill').style.width=`${p.finished/p.total*100}%`;
  $$('.progress-track[role="progressbar"]').forEach(el=>el.setAttribute('aria-valuenow',String(p.finished)));
  $$('[data-action="save-story"]').forEach(button=>{const record=state.stories[storyKey(edition.date,button.dataset.id)];const saved=Boolean(record?.saved);button.setAttribute('aria-pressed',String(saved));button.textContent=saved?'Saved':'Save story';});
  $$('[data-card-status]').forEach(el=>{const r=state.stories[storyKey(edition.date,el.dataset.cardStatus)];el.textContent=r?.needsUpdate?'Updated since you read':r?.finishedAt?(r.depth==='full'?'Read in full':'Overview read'):r?.openedAt?'Opened':'';});
  const start=$('[data-action="start-edition"]');
  if(start) {
    const last=state.lastStory?.date===edition.date && stories.get(state.lastStory.id);
    const unfinished=routeOrder().find(s=>!state.stories[storyKey(edition.date,s.id)]?.finishedAt);
    const target=last && !state.stories[storyKey(edition.date,last.id)]?.finishedAt ? last : unfinished || routeOrder()[0];
    start.href=`#story-${target.id}`;start.textContent=p.finished===p.total?'Read the edition again':p.opened?'Continue my edition':'Start my edition';
  }
}

function focusHeading(container) {
  const heading=$('h1',container);
  if(heading){heading.setAttribute('tabindex','-1');heading.focus({preventScroll:true});}
}

function navigate(hash,{replace=false}={}) {
  if(location.hash===hash){showRoute(false);return;}
  if(replace){history.replaceState(null,'',hash);showRoute(false);}else location.hash=hash;
}

function showRoute(initial=false) {
  let hash;try {hash=decodeURIComponent(location.hash.slice(1) || (edition?'today':'archive'));}catch{hash=edition?'today':'archive';}
  let target=document.getElementById(hash);
  let view=target?.closest('[data-view]');
  if(!view) {
    if(!edition && ['today','topics','review','saved','finish'].includes(hash)){location.assign(`/news/#${hash}`);return;}
    if(hash==='archive' && edition){location.assign('/news/archive/');return;}
    view=document.getElementById(edition?'today':'archive');target=view;
  }
  const previousStory=currentStory;
  currentView=view.dataset.view;
  currentStory=view.dataset.storyId || null;
  $$('[data-view]').forEach(v=>{v.hidden=v!==view;});
  $$('[data-nav]').forEach(n=>{const active=n.dataset.nav===currentView || (currentView==='story'&&n.dataset.nav==='today');n.classList.toggle('is-active',active);if(active)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});
  if(currentStory) {
    const story=stories.get(currentStory);
    if(!isStaleStory(story))markOpened(state,edition,story);persist();
    if(target!==view && target.closest('.story-body'))expanded.add(story.id);
    applyStoryDepth(story);
    restoreQuiz(view,story);
    document.title=`${story.headline} — Context`;
  } else {
    document.title=currentView==='today'?`Context — ${edition.title}`:`${currentView[0].toUpperCase()+currentView.slice(1)} — Context`;
    if(currentView==='review')renderReview(true);
    if(currentView==='saved')renderSaved();
    if(currentView==='finish')renderCompletion();
  }
  if(target!==view) {
    requestAnimationFrame(()=>target.scrollIntoView({block:'start',behavior:'instant'}));
  } else if(previousStory!==currentStory || currentView!=='story') {
    let scroll=0;
    if(currentStory)scroll=Number(state.stories[storyKey(edition.date,currentStory)]?.scrollY)||0;
    requestAnimationFrame(()=>{window.scrollTo({top:scroll,behavior:'instant'});if(!initial)focusHeading(view);});
  }
}

function nextStory(mark=false) {
  if(!currentStory)return;
  const story=stories.get(currentStory);
  if(mark){if(isStaleStory(story)){toast('This story was updated. Open the newer version before marking it read.');return;}finishStory(state,edition,story,isExpanded(story)?'full':'overview');persist();}
  const route=routeOrder();const i=route.findIndex(s=>s.id===currentStory);
  navigate(i+1<route.length?`#story-${route[i+1].id}`:'#finish');
}

function feedbackMarkup(question,choice) {
  const correct=choice===question.answer;
  const title=choice==='unsure'?'Here is the key distinction.':correct?'That follows from the evidence.':'There is a useful distinction here.';
  const option=Number.isInteger(choice)?question.option_explanations[choice]:'';
  return `<p class="feedback-label ${correct?'is-correct':'is-incorrect'}">${title}</p><p><strong>Supported answer: ${esc(question.options[question.answer])}</strong></p><p>${esc(question.explanation)}</p>${option?`<p class="option-explanation">${esc(option)}</p>`:''}`;
}

function showFeedback(container,story,q,choice) {
  $$('.quiz-option',container).forEach((button,i)=>{button.classList.toggle('is-selected',i===choice);button.classList.toggle('is-correct',i===q.answer);button.classList.toggle('is-incorrect',i===choice&&i!==q.answer);button.setAttribute('aria-pressed',String(i===choice));});
  const feedback=$('.quiz-feedback',container);const refs=story.sources.filter(s=>q.source_ids.includes(s.id)).map(s=>`<a href="${esc(safeURL(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.publisher)}</a>`).join(' · ');feedback.innerHTML=feedbackMarkup(q,choice)+`<p class="small-label">Based on ${refs}</p>`;feedback.hidden=false;
  $('.quiz-followup',container).hidden=false;
  const save=$('[data-action="save-concept"]',container);
  if(save)save.textContent=state.concepts[questionKey(edition.date,story,q)]?'Concept saved':'Remember this concept';
}

function restoreQuiz(view,story) {
  for(const q of story.questions || []) {
    const answer=state.answers[questionKey(edition.date,story,q)];
    const box=$(`[data-question-id="${q.id}"]`,view);
    if(answer && box)showFeedback(box,story,q,answer.choice);
  }
}

function renderReview(reset=false) {
  const container=$('#review-content');if(!container)return;
  if(reset)reviewSession=dueConcepts(state).map(c=>c.key);
  reviewSession=reviewSession.filter(key=>state.concepts[key]&&!state.concepts[key].invalidated);
  reviewRevealed=false;
  const active=reviewSession[0]&&state.concepts[reviewSession[0]];
  if(!active) {
    const valid=Object.values(state.concepts).filter(c=>!c.invalidated);
    const next=valid.filter(c=>Number.isFinite(Date.parse(c.dueAt))).sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt))[0];
    container.innerHTML=`<div class="empty-state"><h2>${valid.length?'A good place to pause.':'Save an idea worth keeping.'}</h2><p>${valid.length?`Nothing else is queued for this short session.${next?` Next scheduled revisit: ${esc(new Date(next.dueAt).toLocaleDateString(undefined,{month:'short',day:'numeric'}))}.`:''} You can browse your saved ideas anytime.`:'Read a story, try an optional question, and select “Remember this concept.” Your first revisit will be available the next day.'}</p><a class="button" href="#today">Back to the edition</a>${valid.length?'<a class="button-secondary" href="#saved">Browse saved concepts</a>':''}</div>`;
    return;
  }
  container.innerHTML=`<article class="review-card" data-review-key="${esc(active.key)}"><p class="eyebrow">${reviewSession.length} IN THIS SMALL SESSION · TAKE YOUR TIME</p><p class="review-concept-title">${esc(active.title)}</p><h2>${esc(active.question)}</h2><p class="review-hint">Try putting it into your own words before revealing the explanation.</p><button class="button" data-action="reveal-concept">Reveal explanation</button><div id="review-answer" hidden><h3>The idea to remember</h3><p>${esc(active.answer)}</p><p><a href="${internalStory(active.editionDate,active.storyId,active.sectionId)}">Read the source story</a> · ${esc(active.editionDate)}</p><div class="review-rating"><p>How did that feel?</p><button class="button-secondary" data-action="rate-concept" data-rating="again">Another look tomorrow</button><button class="button" data-action="rate-concept" data-rating="remembered">I remembered the idea</button></div></div><button class="button-text" data-action="skip-review">Skip for now</button></article>`;
}

function renderSaved() {
  const container=$('#saved-content');if(!container)return;
  const saved=Object.entries(state.stories).filter(([,s])=>s.saved).sort((a,b)=>String(b[1].lastOpenedAt||'').localeCompare(String(a[1].lastOpenedAt||'')));
  const cards=Object.values(state.concepts).filter(c=>c.title&&c.question);
  const list=saved.map(([key,s])=>`<article class="archive-entry"><p class="eyebrow">${esc(s.region || 'Story')} · ${esc(s.date)}</p><h3><a href="${internalStory(s.date,s.id)}">${esc(s.title)}</a></h3>${s.needsUpdate?'<p class="status-note">Updated since you last read it.</p>':''}<button class="button-text" data-action="remove-saved" data-key="${esc(key)}">Remove from saved</button></article>`).join('');
  const concepts=cards.map(c=>`<article class="concept-card"><div class="concept-heading"><h3>${esc(c.title)}</h3><button class="button-text" data-action="remove-concept" data-key="${esc(c.key)}">Remove</button></div>${c.invalidated?`<p class="status-note">${esc(c.invalidatedReason)}</p>`:`<details><summary>${esc(c.question)}</summary><p>${esc(c.answer)}</p></details><p class="small-label">${Number.isSafeInteger(c.reviewCount)&&c.reviewCount>=0?c.reviewCount:0} revisit${c.reviewCount===1?'':'s'} · Next ${esc(new Date(c.dueAt).toLocaleDateString(undefined,{month:'short',day:'numeric'}))}</p>`}<a class="text-link" href="${internalStory(c.editionDate,c.storyId,c.sectionId)}">Return to source story</a></article>`).join('');
  container.innerHTML=`<section><div class="section-heading"><h2>Saved stories</h2><span>${saved.length}</span></div>${list||'<p class="empty-state">A story worth returning to? Select “Save story” while reading.</p>'}</section><section><div class="section-heading"><h2>Ideas to remember</h2><span>${cards.length}</span></div><div class="saved-concepts">${concepts||'<p class="empty-state">Saved concepts from understanding checks will appear here.</p>'}</div></section>`;
}

function renderCompletion() {
  if(!edition)return;
  const p=editionProgress(state,edition);
  $('#completion-summary').textContent=`You’ve reached the end of this reading route. ${p.opened} of ${p.total} stories opened; ${p.full} marked read in full. You can return to any story whenever you like.`;
  $('#completion-regions').innerHTML=Object.entries({world:'World',us:'U.S.',india:'India'}).map(([region,label])=>{const items=edition.stories.filter(s=>s.region===region);const opened=items.filter(s=>state.stories[storyKey(edition.date,s.id)]?.openedAt).length;return `<div><strong>${label}</strong><span>${opened} of ${items.length} stories opened</span></div>`;}).join('');
  const count=Object.values(state.concepts).filter(c=>c.editionDate===edition.date&&!c.invalidated).length;
  $('#completion-recall').textContent=count?`${count} idea${count===1?'':'s'} saved for another thought.`:'Carry one idea forward: save a concept from any understanding check.';
}

function filterStories() {
  const query=($('#story-search')?.value || '').trim().toLocaleLowerCase();
  let count=0;
  $$('#topic-results [data-card-story]').forEach(card=>{const s=stories.get(card.dataset.cardStory);const text=[s.headline,s.topic,s.dek,s.summary,...s.sections.flatMap(x=>x.paragraphs)].join(' ').toLocaleLowerCase();const visible=(activeRegion==='all'||s.region===activeRegion)&&text.includes(query);card.hidden=!visible;if(visible)count++;});
  $('#search-results-label').textContent=`${count} stor${count===1?'y':'ies'}${activeRegion==='all'?'':` in ${activeRegion==='us'?'the U.S.':activeRegion==='india'?'India':'World'}`}`;
  $('#search-empty').hidden=count>0;
}

async function share(id=null) {
  const s=id&&stories.get(id);
  const url=`https://aditya9729.github.io${s?internalStory(edition.date,s.id):edition?`/news/editions/${edition.date}/`:'/news/'}`;
  const title=s?s.headline:edition?`Context — ${edition.title}`:'Context — Understand the day. Remember what matters.';
  try {if(navigator.share){await navigator.share({title,url});return;}} catch(error){if(error.name==='AbortError')return;}
  try {await navigator.clipboard.writeText(url);toast('Link copied. Share a little context.');}
  catch {toast(`Share this link: ${url}`);}
}

document.addEventListener('click',async event=>{
  const control=event.target.closest('[data-action]');if(!control)return;
  const action=control.dataset.action;
  if(['set-depth','start-edition','browse-stories','open-full','next-story'].includes(action))event.preventDefault();
  if(action==='set-depth')setMode(control.dataset.depth);
  if(action==='start-edition')navigate(control.getAttribute('href'));
  if(action==='browse-stories'){navigate('#edition-stories');}
  if(action==='open-full'){setMode('full');navigate('#today');}
  if(action==='expand-story'){expanded.add(currentStory);applyStoryDepth(stories.get(currentStory));$('.story-body',document.getElementById(`story-${currentStory}`)).scrollIntoView({block:'start',behavior:motionBehavior()});}
  if(action==='finish-story')nextStory(true);
  if(action==='next-story')nextStory(false);
  if(action==='font-size'){state.fontSize=control.dataset.size;persist();}
  if(action==='save-story') {
    const s=stories.get(control.dataset.id);if(!s)return;
    const record=setSavedStory(state,edition,s);persist();toast(record.saved?'Saved for another moment.':'Removed from saved stories.');
  }
  if(action==='share-story')await share(control.dataset.id);
  if(action==='share-edition')await share();
  if(action==='answer') {
    const box=control.closest('[data-question-id]');const s=stories.get(box.dataset.quizStory);const q=s.questions.find(q=>q.id===box.dataset.questionId);const choice=control.dataset.answer==='unsure'?'unsure':Number(control.dataset.answer);
    if(q.version!==s.version || isStaleStory(s))return;
    recordAnswer(state,edition,s,q,choice);persist();showFeedback(box,s,q,choice);$('.quiz-feedback',box).focus({preventScroll:true});
  }
  if(action==='skip-quiz'){const q=control.closest('.quiz');q.dataset.skipped='true';q.hidden=true;const end=$('.story-end',q.closest('.article-main'));end.scrollIntoView({block:'center',behavior:motionBehavior()});$('button',end).focus({preventScroll:true});}
  if(action==='save-concept') {
    const s=stories.get(control.dataset.story);if(isStaleStory(s))return;const q=s.questions.find(q=>q.id===control.dataset.question);const c=saveConcept(state,edition,s,q);persist();if(c){control.textContent='Concept saved';toast('Concept saved. Your first revisit is tomorrow.');}
  }
  if(action==='reveal-concept'){reviewRevealed=true;$('#review-answer').hidden=false;control.hidden=true;$('#review-answer').setAttribute('tabindex','-1');$('#review-answer').focus({preventScroll:true});}
  if(action==='rate-concept' && reviewRevealed){reviewConcept(state,reviewSession[0],control.dataset.rating);reviewSession.shift();persist();renderReview();focusHeading($('#review'));}
  if(action==='skip-review'){reviewSession.shift();renderReview();focusHeading($('#review'));}
  if(action==='remove-saved'){if(state.stories[control.dataset.key])state.stories[control.dataset.key].saved=false;persist();renderSaved();}
  if(action==='remove-concept'){delete state.concepts[control.dataset.key];persist();renderSaved();}
  if(action==='filter-region'){activeRegion=control.dataset.region;$$('[data-action="filter-region"]').forEach(b=>{const on=b===control;b.setAttribute('aria-pressed',String(on));b.classList.toggle('is-active',on);});filterStories();}
  if(action==='explainer-tab') {
    const widget=control.closest('[data-explainer]');$$('[role="tab"]',widget).forEach(t=>{const active=t===control;t.setAttribute('aria-selected',String(active));t.tabIndex=active?0:-1;});$$('[role="tabpanel"]',widget).forEach(p=>{p.hidden=p.id!==control.dataset.panel;});
  }
  if(action==='export-progress') {
    const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`context-reading-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),500);toast('Your reading data has been exported.');
  }
  if(action==='reset-progress'){control.dataset.action='confirm-reset';control.textContent='Confirm: clear saved stories and review history';setTimeout(()=>{if(control.dataset.action==='confirm-reset'){control.dataset.action='reset-progress';control.textContent='Clear my reading data';}},8000);}
  if(action==='confirm-reset'){state=initialState();expanded=new Set();try{storage?.removeItem(STORAGE_KEY);}catch{}$$('.quiz').forEach(q=>{delete q.dataset.skipped;$('.quiz-feedback',q).hidden=true;$('.quiz-followup',q).hidden=true;$$('.quiz-option',q).forEach(b=>{b.classList.remove('is-selected','is-correct','is-incorrect');b.removeAttribute('aria-pressed');});});setMode('guided');control.dataset.action='reset-progress';control.textContent='Clear my reading data';toast('Reading data cleared from this browser.');}
});

document.addEventListener('keydown',event=>{
  if(!event.target.matches('[role="tab"]')||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();const tabs=$$('[role="tab"]',event.target.closest('[role="tablist"]'));let i=tabs.indexOf(event.target);i=event.key==='Home'?0:event.key==='End'?tabs.length-1:(i+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[i].click();tabs[i].focus();
});

$('#story-search')?.addEventListener('input',filterStories);
$('#archive-search')?.addEventListener('input',event=>{const q=event.target.value.toLocaleLowerCase();let count=0;$$('[data-archive-entry]').forEach(x=>{x.hidden=!x.textContent.toLocaleLowerCase().includes(q);if(!x.hidden)count++;});$('#archive-empty').hidden=count>0;});
let scrollTimer;
window.addEventListener('scroll',()=>{clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{if(currentStory){const r=state.stories[storyKey(edition.date,currentStory)];if(r){r.scrollY=window.scrollY;writeState(storage,state);}}},180);},{passive:true});
window.addEventListener('hashchange',()=>showRoute(false));
window.addEventListener('pagehide',()=>{if(currentStory){const r=state.stories[storyKey(edition.date,currentStory)];if(r)r.scrollY=window.scrollY;}writeState(storage,state);});

function init() {
  document.body.classList.add('enhanced');
  $$('[data-explainer]').forEach(w=>$$('[role="tabpanel"]',w).forEach((p,i)=>{p.hidden=i!==0;}));
  reconcileVersions(state,archive);setMode(state.mode);showRoute(true);
  if(edition){
    const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    if(localDate!==edition.date){const b=$('#edition-freshness');b.hidden=false;b.innerHTML=`You’re reading the ${esc(edition.date)} edition. <a href="/news/">Open the latest published edition</a>.`;}
  }
  fetch('/news/archive.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{const list=Array.isArray(data)?data:Array.isArray(data?.editions)?data.editions:null;if(list){archive=list;if(reconcileVersions(state,list)){persist();if(currentView==='review')renderReview(true);if(currentView==='saved')renderSaved();}if(currentStory)applyStoryDepth(stories.get(currentStory));}}).catch(()=>{});
}

try {init();} catch(error) {
  document.body.classList.remove('enhanced');$$('[data-view],.story-body,[role="tabpanel"]').forEach(x=>{x.hidden=false;});
  const status=document.createElement('p');status.className='status-note';status.textContent='The interactive reader could not start. The complete edition and sources remain available below.';$('#main').prepend(status);
  console.error('Context reader initialization failed',error);
}
