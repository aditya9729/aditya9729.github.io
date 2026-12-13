import test from 'node:test';
import assert from 'node:assert/strict';
import {leadStoryIds,readingOrder} from '../assets/learning.js';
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
