/* Device-local reading and review state. Content always comes from a dated edition. */
export const STORAGE_KEY = 'context:reader:v1';
const DAY = 86400000;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const cleanMap = value => object(value) ? Object.fromEntries(Object.entries(value).filter(([k,v]) => k.length < 240 && k !== '__proto__' && k !== 'constructor' && object(v)).slice(-2000)) : {};

export function initialState() {
  return {version:1, mode:'guided', fontSize:'normal', stories:{}, concepts:{}, answers:{}, lastStory:null};
}

export function normalizeState(value) {
  if (!object(value) || value.version !== 1) return initialState();
  return {
    version:1,
    mode:['overview','guided','full'].includes(value.mode) ? value.mode : 'guided',
    fontSize:value.fontSize === 'large' ? 'large' : 'normal',
    stories:cleanMap(value.stories), concepts:cleanMap(value.concepts), answers:cleanMap(value.answers),
    lastStory:object(value.lastStory) ? value.lastStory : null
  };
}

export function readState(storage) {
  try { return normalizeState(JSON.parse(storage.getItem(STORAGE_KEY))); }
  catch { return initialState(); }
}

export function writeState(storage,state) {
  try { storage.setItem(STORAGE_KEY,JSON.stringify(state)); return true; }
  catch { return false; }
}

export const storyKey = (date,id) => `${date}:${id}`;
export const questionKey = (date,story,q) => `${date}:${story.id}:v${story.version}:${q.id}`;

export function leadStoryIds(edition) {
  return ['world','us','india'].map(region=>edition.stories.find(s=>s.region===region&&s.lead)||edition.stories.find(s=>s.region===region)).filter(Boolean).map(s=>s.id);
}

export function readingOrder(edition,mode) {
  if(mode!=='guided')return edition.stories;
  const ids=leadStoryIds(edition);
  return ids.map(id=>edition.stories.find(s=>s.id===id)).concat(edition.stories.filter(s=>!ids.includes(s.id)));
}

export function readingDepth(state,edition,story) {
  const record=state.stories[storyKey(edition.date,story.id)];
  if(record?.readingDepthVersion===story.version && ['overview','full'].includes(record.readingDepth))return record.readingDepth;
  if(state.mode==='overview')return 'overview';
  if(state.mode==='full')return 'full';
  return leadStoryIds(edition).includes(story.id) ? 'full' : 'overview';
}

function clearObsoleteReadingDepth(record,currentVersion) {
  const hasPreference=record.readingDepth!==undefined || record.readingDepthVersion!==undefined;
  if(!hasPreference || (Number.isInteger(record.readingDepthVersion) && record.readingDepthVersion>=currentVersion))return false;
  delete record.readingDepth;
  delete record.readingDepthVersion;
  return true;
}

export function setReadingDepth(state,edition,story,depth) {
  if(!['overview','full'].includes(depth))return null;
  const old=state.stories[storyKey(edition.date,story.id)] || {};
  // A cached page cannot replace a newer version's preference or read record.
  if(old.version>story.version || old.readingDepthVersion>story.version)return null;
  const record=setSavedStory(state,edition,story,Boolean(old.saved));
  record.readingDepth=depth;
  record.readingDepthVersion=story.version;
  return record;
}

export function isStoryComplete(state,edition,story) {
  const record=state.stories[storyKey(edition.date,story.id)];
  if(!record || record.version!==story.version || record.needsUpdate || !record.finishedAt)return false;
  return record.depth==='full' || (record.depth==='overview' && readingDepth(state,edition,story)==='overview');
}

export function routeProgress(state,edition) {
  const progress={complete:0,total:edition.stories.length,opened:0,full:0,overview:0};
  for(const story of edition.stories) {
    const record=state.stories[storyKey(edition.date,story.id)];
    // Opened records remain a history of visits; completion counts require the
    // displayed revision, while complete also respects the selected depth.
    if(record?.openedAt)progress.opened++;
    if(record?.version===story.version && !record.needsUpdate && record.finishedAt) {
      if(record.depth==='full')progress.full++;
      if(record.depth==='overview')progress.overview++;
    }
    if(isStoryComplete(state,edition,story))progress.complete++;
  }
  return progress;
}

export function resumeStory(state,edition) {
  const route=readingOrder(edition,state.mode);
  const last=state.lastStory?.date===edition.date ? route.find(story=>story.id===state.lastStory.id) : null;
  if(last && !isStoryComplete(state,edition,last))return last;
  return route.find(story=>!isStoryComplete(state,edition,story)) || route[0] || null;
}

export function markOpened(state,edition,story,now=new Date()) {
  const key=storyKey(edition.date,story.id);
  const old=state.stories[key] || {};
  // A previously cached edition must not replace a newer read record.
  if (old.version > story.version) {
    state.lastStory={date:edition.date,id:story.id};
    return old;
  }
  state.stories[key]={...old,id:story.id,date:edition.date,title:story.headline,region:story.region,version:story.version,openedAt:old.openedAt || now.toISOString(),lastOpenedAt:now.toISOString()};
  clearObsoleteReadingDepth(state.stories[key],story.version);
  if (old.version && old.version < story.version) {
    state.stories[key].finishedAt=null;
    state.stories[key].depth=null;
    state.stories[key].needsUpdate=false;
  }
  state.lastStory={date:edition.date,id:story.id};
  return state.stories[key];
}

export function setSavedStory(state,edition,story,saved) {
  const key=storyKey(edition.date,story.id);
  const old=state.stories[key] || {};
  const version=Number.isInteger(old.version) && old.version>0 ? old.version : story.version;
  const olderPage=story.version<version;
  const record={...old,id:story.id,date:edition.date,title:olderPage ? old.title || story.headline : story.headline,region:olderPage ? old.region || story.region : story.region,version,saved:typeof saved==='boolean' ? saved : !old.saved};
  clearObsoleteReadingDepth(record,story.version);
  // Saving is not reading. Keep the actual read version and retire completion
  // from the old revision without creating an openedAt timestamp.
  if (story.version>version) {
    record.finishedAt=null;
    record.depth=null;
    record.needsUpdate=true;
  }
  state.stories[key]=record;
  return record;
}

export function finishStory(state,edition,story,depth,now=new Date()) {
  const record=markOpened(state,edition,story,now);
  if (record.version!==story.version || record.needsUpdate) return record;
  record.finishedAt=now.toISOString();
  record.depth=(record.depth === 'full' || depth === 'full') ? 'full' : 'overview';
  return record;
}

export function recordAnswer(state,edition,story,q,choice,now=new Date()) {
  const key=questionKey(edition.date,story,q);
  const first=state.answers[key];
  state.answers[key]={choice,correct:choice===q.answer,firstChoice:first ? first.firstChoice : choice,firstCorrect:first ? first.firstCorrect : choice===q.answer,attempts:(first?.attempts || 0)+1,at:now.toISOString(),storyVersion:story.version};
  return state.answers[key];
}

export function saveConcept(state,edition,story,q,now=new Date()) {
  if (!q.durable || q.version !== story.version) return null;
  const key=questionKey(edition.date,story,q);
  if (state.concepts[key]) return state.concepts[key];
  const sources=story.sources.filter(s=>q.source_ids.includes(s.id));
  const card={key,conceptId:q.concept.id,title:q.concept.title,question:q.concept.question,answer:q.concept.answer,storyId:story.id,storyTitle:story.headline,storyVersion:story.version,editionDate:edition.date,questionId:q.id,sectionId:q.section_id,sources,createdAt:now.toISOString(),dueAt:new Date(now.getTime()+DAY).toISOString(),reviewCount:0,invalidated:false};
  state.concepts[key]=card;
  return card;
}

export function reconcileVersions(state,archive) {
  let changed=false;
  const versions=new Map();
  for(const edition of archive || []) for(const [id,version] of Object.entries(edition.story_versions || {})) versions.set(storyKey(edition.date,id),version);
  for(const card of Object.values(state.concepts)) {
    const current=versions.get(storyKey(card.editionDate,card.storyId));
    if(current > card.storyVersion && !card.invalidated) {card.invalidated=true;card.invalidatedReason='The source story was updated. Read the current version before reviewing this concept.';changed=true;}
  }
  for(const record of Object.values(state.stories)) {
    const current=versions.get(storyKey(record.date,record.id));
    if(current > record.version && !record.needsUpdate) {record.needsUpdate=true;changed=true;}
    if(current && clearObsoleteReadingDepth(record,current))changed=true;
  }
  return changed;
}

export function dueConcepts(state,now=new Date(),limit=3) {
  return Object.values(state.concepts).filter(c=>!c.invalidated && c.title && c.question && c.answer && Number.isFinite(Date.parse(c.dueAt)) && Date.parse(c.dueAt)<=now.getTime()).sort((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt)).slice(0,limit);
}

export function reviewConcept(state,key,rating,now=new Date()) {
  const card=state.concepts[key];
  if(!card || card.invalidated || !['again','remembered'].includes(rating)) return null;
  card.reviewCount=(card.reviewCount || 0)+1;
  card.lastReviewedAt=now.toISOString();
  card.lastRating=rating;
  const interval=rating==='again' ? 1 : 7;
  card.dueAt=new Date(now.getTime()+interval*DAY).toISOString();
  return card;
}

export function editionProgress(state,edition) {
  const records=edition.stories.map(story=>({story,record:state.stories[storyKey(edition.date,story.id)]})).filter(({record})=>record);
  const valid=records.filter(({story,record})=>record.version===story.version && !record.needsUpdate).map(({record})=>record);
  return {opened:records.filter(({record})=>record.openedAt).length,finished:valid.filter(r=>r.finishedAt).length,full:valid.filter(r=>r.finishedAt && r.depth==='full').length,total:edition.stories.length};
}
