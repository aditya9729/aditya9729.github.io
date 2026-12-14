import test from 'node:test';
import assert from 'node:assert/strict';
import {leadStoryIds,readingOrder,readingDepth,setReadingDepth,isStoryComplete,routeProgress,resumeStory} from '../assets/learning.js';
import {initialState,readState,writeState,markOpened,finishStory,setSavedStory,recordAnswer,saveConcept,reconcileVersions,dueConcepts,reviewConcept,editionProgress,questionKey,storyKey} from '../assets/learning.js';

const day0=new Date('2026-12-13T12:00:00Z');
const story={id:'capacity',version:1,headline:'Capacity and demand',region:'world',sources:[{id:'s1',url:'https://example.org/report'}]};
const edition={date:'2026-12-13',stories:[story]};
const q={id:'capacity-check',version:1,answer:1,source_ids:['s1'],durable:true,section_id:'mechanism',concept:{id:'capacity-demand',title:'Capacity and demand',question:'Does capacity equal demand?',answer:'No; demand is actual arrivals.'}};

test('guided reading has one regional lead even when optional lead flags are omitted',()=>{
  const e={stories:[{id:'w1',region:'world'},{id:'w2',region:'world'},{id:'u1',region:'us'},{id:'i1',region:'india'}]};
  assert.deepEqual(leadStoryIds(e),['w1','u1','i1']);
  assert.deepEqual(readingOrder(e,'guided').map(s=>s.id),['w1','u1','i1','w2']);
  assert.deepEqual(readingOrder(e,'full'),e.stories);
});

test('blocked storage never prevents reading; malformed data resets safely',()=>{
  const denied={getItem(){throw new Error('denied')},setItem(){throw new Error('denied')}};
  assert.deepEqual(readState(denied),initialState());
  assert.equal(writeState(denied,initialState()),false);
  assert.deepEqual(readState({getItem:()=>'{broken'}),initialState());
});

test('opening and finishing are distinct, and an overview is not a full read',()=>{
  const s=initialState();markOpened(s,edition,story,day0);
  assert.deepEqual(editionProgress(s,edition),{opened:1,finished:0,full:0,total:1});
  finishStory(s,edition,story,'overview',day0);assert.equal(editionProgress(s,edition).full,0);
  finishStory(s,edition,story,'full',day0);assert.equal(editionProgress(s,edition).full,1);
});

test('a saved concept is not immediately due, then moves one day or one week',()=>{
  const s=initialState();const c=saveConcept(s,edition,story,q,day0);
  assert.equal(dueConcepts(s,day0).length,0);
  const day1=new Date('2026-12-14T12:00:00Z');assert.equal(dueConcepts(s,day1).length,1);
  reviewConcept(s,c.key,'again',day1);assert.equal(c.dueAt,'2026-12-15T12:00:00.000Z');
  reviewConcept(s,c.key,'remembered',new Date(c.dueAt));assert.equal(c.dueAt,'2026-12-22T12:00:00.000Z');
});

test('an archive correction retires a saved old question even on a later edition',()=>{
  const s=initialState();const c=saveConcept(s,edition,story,q,day0);
  reconcileVersions(s,[{date:'2026-12-13',story_versions:{capacity:2}},{date:'2026-12-14',story_versions:{another:1}}]);
  assert.equal(c.invalidated,true);assert.equal(dueConcepts(s,new Date('2027-01-01')).length,0);
  assert.equal(reviewConcept(s,c.key,'remembered'),null);
});

test('review queue is bounded and repeated saves do not reset the schedule',()=>{
  const s=initialState();const a=saveConcept(s,edition,story,q,day0);
  assert.equal(saveConcept(s,edition,story,q,new Date('2026-12-20')),a);
  assert.equal(Object.keys(s.concepts).length,1);
  for(let i=0;i<6;i++)saveConcept(s,edition,story,{...q,id:`q-${i}`},day0);
  assert.equal(dueConcepts(s,new Date('2026-12-20')).length,3);
});

test('answer retries retain the first attempt and story version keys separate revisions',()=>{
  const s=initialState();recordAnswer(s,edition,story,q,0,day0);const r=recordAnswer(s,edition,story,q,1,day0);
  assert.equal(r.correct,true);assert.equal(r.firstCorrect,false);assert.equal(r.attempts,2);
  assert.notEqual(questionKey(edition.date,story,q),questionKey(edition.date,{...story,version:2},q));
  assert.equal(saveConcept(s,edition,{...story,version:2},q,day0),null);
});

test('saving a story never marks it opened or finished',()=>{
  const s=initialState();const saved=setSavedStory(s,edition,story);
  assert.equal(saved.saved,true);
  assert.equal(saved.version,1);
  assert.equal(saved.openedAt,undefined);
  assert.deepEqual(editionProgress(s,edition),{opened:0,finished:0,full:0,total:1});
  assert.equal(setSavedStory(s,edition,story).saved,false);
});

test('saving a corrected story preserves the read version and clears obsolete completion',()=>{
  const s=initialState();finishStory(s,edition,story,'full',day0);
  const revised={...story,version:2,headline:'Corrected capacity and demand'};
  const revisedEdition={...edition,stories:[revised]};
  // Corrected content itself is enough to reject an old completion, even if
  // the separate archive index has not loaded yet.
  assert.equal(editionProgress(s,revisedEdition).finished,0);
  const saved=setSavedStory(s,revisedEdition,revised,true);
  assert.equal(saved.version,1);
  assert.equal(saved.needsUpdate,true);
  assert.equal(saved.finishedAt,null);
  assert.equal(saved.depth,null);
  const opened=markOpened(s,revisedEdition,revised,day0);
  assert.equal(opened.version,2);
  assert.equal(opened.needsUpdate,false);
  assert.equal(editionProgress(s,revisedEdition).full,0);
  finishStory(s,revisedEdition,revised,'full',day0);
  assert.equal(editionProgress(s,revisedEdition).full,1);
  assert.equal(setSavedStory(s,revisedEdition,revised,false).finishedAt,day0.toISOString());
});

test('a stale older archive cannot invalidate newer reading or saved concepts',()=>{
  const s=initialState();const revised={...story,version:2};
  const revisedEdition={...edition,stories:[revised]};
  finishStory(s,revisedEdition,revised,'full',day0);
  const card=saveConcept(s,revisedEdition,revised,{...q,version:2},day0);
  assert.equal(reconcileVersions(s,[{date:edition.date,story_versions:{capacity:1}}]),false);
  assert.equal(card.invalidated,false);
  assert.equal(s.stories[storyKey(edition.date,story.id)].needsUpdate,undefined);
  assert.equal(editionProgress(s,revisedEdition).full,1);
});

test('an old cached page cannot downgrade newer metadata or rewrite its completion',()=>{
  const s=initialState();const revised={...story,version:2,headline:'Corrected headline'};
  const revisedEdition={...edition,stories:[revised]};
  finishStory(s,revisedEdition,revised,'full',day0);
  const later=new Date('2026-12-14T12:00:00Z');
  const saved=setSavedStory(s,edition,story,true);
  assert.equal(saved.title,'Corrected headline');
  assert.equal(saved.version,2);
  const opened=markOpened(s,edition,story,later);
  assert.equal(opened.version,2);
  const finished=finishStory(s,edition,story,'overview',later);
  assert.equal(finished.finishedAt,day0.toISOString());
  assert.equal(finished.depth,'full');
  assert.equal(editionProgress(s,revisedEdition).full,1);
});

test('a known newer correction blocks marking stale content finished',()=>{
  const s=initialState();markOpened(s,edition,story,day0);
  reconcileVersions(s,[{date:edition.date,story_versions:{capacity:2}}]);
  const record=finishStory(s,edition,story,'full',day0);
  assert.equal(record.needsUpdate,true);
  assert.equal(record.finishedAt,undefined);
  assert.equal(editionProgress(s,edition).full,0);
});

test('switching from overview to full makes overview reads resumable again',()=>{
  const next={...story,id:'next-story',region:'us'};
  const e={...edition,stories:[story,next]};const s=initialState();s.mode='overview';
  finishStory(s,e,story,'overview',day0);
  assert.equal(isStoryComplete(s,e,story),true);
  assert.equal(resumeStory(s,e),next);
  s.mode='full';
  assert.equal(isStoryComplete(s,e,story),false);
  assert.equal(resumeStory(s,e),story);
  assert.deepEqual(routeProgress(s,e),{complete:0,total:2,opened:1,full:0,overview:1});
  finishStory(s,e,story,'full',day0);
  assert.equal(resumeStory(s,e),next);
  assert.deepEqual(routeProgress(s,e),{complete:1,total:2,opened:1,full:1,overview:0});
});

test('corrections are incomplete and resumable even while their old finishedAt remains',()=>{
  const next={...story,id:'next-story',region:'us'};
  const e={...edition,stories:[story,next]};const s=initialState();
  finishStory(s,e,story,'full',day0);finishStory(s,e,next,'full',day0);
  reconcileVersions(s,[{date:e.date,story_versions:{capacity:2,'next-story':1}}]);
  assert.equal(s.stories[storyKey(e.date,story.id)].finishedAt,day0.toISOString());
  assert.equal(isStoryComplete(s,e,story),false);
  assert.equal(resumeStory(s,e),story);
  const revised={...story,version:2};const revisedEdition={...e,stories:[revised,next]};
  assert.equal(isStoryComplete(s,revisedEdition,revised),false);
  assert.deepEqual(routeProgress(s,revisedEdition),{complete:1,total:2,opened:2,full:1,overview:0});
  finishStory(s,revisedEdition,revised,'full',day0);
  assert.equal(isStoryComplete(s,revisedEdition,revised),true);
  assert.equal(routeProgress(s,revisedEdition).complete,2);
});

test('manual reading depth persists without recording a visit or changing completion history',()=>{
  const s=initialState();assert.equal(readingDepth(s,edition,story),'full');
  const record=setReadingDepth(s,edition,story,'overview');
  assert.equal(record.openedAt,undefined);assert.equal(record.finishedAt,undefined);
  assert.equal(record.readingDepthVersion,story.version);
  let serialized;const storage={setItem(_key,value){serialized=value;},getItem(){return serialized;}};
  assert.equal(writeState(storage,s),true);const restored=readState(storage);
  assert.equal(readingDepth(restored,edition,story),'overview');
  finishStory(restored,edition,story,'overview',day0);
  assert.equal(isStoryComplete(restored,edition,story),true);
  setReadingDepth(restored,edition,story,'full');
  assert.equal(restored.stories[storyKey(edition.date,story.id)].finishedAt,day0.toISOString());
  assert.equal(isStoryComplete(restored,edition,story),false);
  assert.equal(resumeStory(restored,edition),story);
  const unchanged=JSON.stringify(restored);
  assert.equal(setReadingDepth(restored,edition,story,'guided'),null);
  assert.equal(JSON.stringify(restored),unchanged);
  // Explicit global mode changes clear these fields in the app; ordinary
  // initialization preserves them.
  delete restored.stories[storyKey(edition.date,story.id)].readingDepth;
  delete restored.stories[storyKey(edition.date,story.id)].readingDepthVersion;
  restored.mode='overview';assert.equal(readingDepth(restored,edition,story),'overview');
});

test('guided progress requires full regional leads and overview supporting stories',()=>{
  const support={...story,id:'world-support'};
  const us={...story,id:'us-lead',region:'us'};
  const india={...story,id:'india-lead',region:'india'};
  const e={...edition,stories:[story,support,us,india]};const s=initialState();
  assert.deepEqual(e.stories.map(item=>readingDepth(s,e,item)),['full','overview','full','full']);
  finishStory(s,e,story,'full',day0);finishStory(s,e,support,'overview',day0);
  finishStory(s,e,us,'overview',day0);markOpened(s,e,india,day0);
  assert.deepEqual(routeProgress(s,e),{complete:2,total:4,opened:4,full:1,overview:2});
  assert.equal(resumeStory(s,e),india);
  finishStory(s,e,india,'full',day0);
  assert.equal(resumeStory(s,e),us);
  finishStory(s,e,us,'full',day0);
  assert.deepEqual(routeProgress(s,e),{complete:4,total:4,opened:4,full:3,overview:1});
  assert.equal(resumeStory(s,e),story);
});

test('corrections clear obsolete depth preferences without erasing a newer preference',()=>{
  const s=initialState();setReadingDepth(s,edition,story,'overview');
  finishStory(s,edition,story,'overview',day0);
  reconcileVersions(s,[{date:edition.date,story_versions:{capacity:2}}]);
  const old=s.stories[storyKey(edition.date,story.id)];
  assert.equal(old.readingDepth,undefined);assert.equal(old.readingDepthVersion,undefined);
  assert.equal(readingDepth(s,edition,story),'full');
  const revised={...story,version:2};const e={...edition,stories:[revised]};
  setReadingDepth(s,e,revised,'overview');
  assert.equal(s.stories[storyKey(e.date,story.id)].version,1);
  assert.equal(isStoryComplete(s,e,revised),false);
  markOpened(s,e,revised,day0);
  assert.equal(readingDepth(s,e,revised),'overview');
  assert.equal(setReadingDepth(s,edition,story,'full'),null);
  assert.equal(reconcileVersions(s,[{date:e.date,story_versions:{capacity:1}}]),false);
  assert.equal(readingDepth(s,e,revised),'overview');
  // An updated edition also invalidates a stale preference before archive fetch.
  const newer={...revised,version:3};setSavedStory(s,{...e,stories:[newer]},newer,true);
  assert.equal(s.stories[storyKey(e.date,story.id)].readingDepth,undefined);
});

test('depth ignores a different version and resume ignores a different edition',()=>{
  const s=initialState();setReadingDepth(s,edition,story,'overview');
  const revised={...story,version:2};const e={...edition,stories:[revised]};
  assert.equal(readingDepth(s,e,revised),'full');
  s.lastStory={date:'2026-12-12',id:story.id};
  assert.equal(resumeStory(s,e),revised);
  assert.equal(resumeStory(s,{...e,stories:[]}),null);
  assert.deepEqual(routeProgress(s,{...e,stories:[]}),{complete:0,total:0,opened:0,full:0,overview:0});
});
