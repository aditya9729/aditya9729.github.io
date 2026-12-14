import test from 'node:test';
import assert from 'node:assert/strict';
import {practiceEntries,renderPracticeCard,renderPracticeSummary} from '../assets/practice.js';
import {questionKey} from '../assets/learning.js';

const question = {
  id:'funding-check',version:2,prompt:'What should you check?',
  options:['All agencies share one deadline.','Check coverage and duration.','Authorization guarantees funding.'],
  answer:1,explanation:'The law can contain different funding periods.',
  option_explanations:['Different agencies can have different deadlines.','Scope and duration matter.','Authorization and appropriation differ.'],
  section_id:'mechanism',source_ids:['official'],durable:true,
  concept:{id:'funding-scope',title:'Scope and duration',question:'What should you check?',answer:'Coverage and duration.'}
};
const story = {
  id:'funding',version:2,region:'us',topic:'Government',headline:'Funding for the year ahead',
  sources:[
    {id:'official',publisher:'Primary agency',title:'The signed measure',url:'https://example.org/measure?a=1&b=2'},
    {id:'unrelated',publisher:'Other publisher',title:'Another report',url:'https://example.org/unrelated'}
  ],questions:[question]
};
const edition = {date:'2026-12-13',stories:[story]};
const entry = practiceEntries(edition)[0];
const card = (answer=null,extra={}) => renderPracticeCard({entry,index:0,total:2,answer,...extra});
const optionButtons = html => [...html.matchAll(/<button[^>]*data-action="practice-answer"[^>]*>/g)].map(match=>match[0]);

test('entries preserve edition order and use versioned learning keys without mutation',()=>{
  const stale={...question,id:'old',version:1};
  const second={...story,id:'second',questions:[question]};
  const input={...edition,stories:[{...story,questions:[stale,question]},second,{...story,id:'bad-version',version:0,questions:[{...question,version:0}]}]};
  const before=JSON.stringify(input);
  const entries=practiceEntries(input);
  assert.deepEqual(entries.map(x=>x.story.id),['funding','second']);
  assert.equal(entries[0].key,questionKey(input.date,input.stories[0],question));
  assert.equal(entries[0].question,question);
  assert.equal(JSON.stringify(input),before);
  assert.deepEqual(practiceEntries(null),[]);
});

test('unanswered card does not reveal the answer and permits skipping forward',()=>{
  const html=card();
  assert.match(html,/id="practice-prompt"/);
  assert.match(html,/Question 1 of 2/);
  assert.equal(optionButtons(html).length,4);
  assert.ok(optionButtons(html).every(button=>!button.includes('disabled')));
  assert.match(html,/data-action="practice-prev" disabled/);
  assert.match(html,/data-action="practice-next">Next question/);
  assert.doesNotMatch(html,/Correct answer:|data-action="practice-retry"/);
  assert.match(html,/href="#story-funding--mechanism"/);
  assert.match(html,/Sources for this question/);
  assert.match(html,/Primary agency — The signed measure<\/a>/);
});

test('question and choices precede provenance, with source links available in every answer state',()=>{
  for(const answer of [null,{choice:0},{choice:'unsure'}]) {
    const html=card(answer);
    const header=html.match(/<header>([\s\S]*?)<\/header>/)[1];
    assert.match(header,/Question 1 of 2/);
    assert.match(header,/U\.S\.<\/span><span>Government/);
    assert.doesNotMatch(header,/From:|Primary agency|practice-story|practice-sources/);
    const ordered=['id="practice-prompt"','class="quiz-options"','id="practice-feedback"','class="practice-provenance"','class="practice-context-link"'];
    for(let i=1;i<ordered.length;i++) assert.ok(html.indexOf(ordered[i-1])<html.indexOf(ordered[i]));
    assert.equal((html.match(/href="https:\/\/example\.org\/measure\?a=1&amp;b=2"/g)||[]).length,1);
    assert.match(html,/class="practice-story">From: <a href="#story-funding">Funding for the year ahead<\/a>/);
  }
});

test('wrong answer locks choices and explains the correct and chosen options with cited sources',()=>{
  const html=card({choice:0});
  assert.ok(optionButtons(html).every(button=>button.includes('disabled')));
  assert.match(html,/is-selected is-incorrect/);
  assert.match(html,/Correct answer:<\/strong> B\. Check coverage and duration\./);
  assert.match(html,/The law can contain different funding periods\./);
  assert.match(html,/Different agencies can have different deadlines\./);
  assert.match(html,/aria-live="polite" tabindex="-1"/);
  assert.match(html,/href="https:\/\/example\.org\/measure\?a=1&amp;b=2"/);
  assert.doesNotMatch(html,/example\.org\/unrelated/);
  assert.match(html,/data-action="practice-retry"/);
  assert.match(html,/data-action="practice-save-concept"/);
});

test('correct, unsure and final-card states are explicit without claiming first-choice success',()=>{
  const correct=card({choice:1});
  assert.match(correct,/Your choice was correct\./);
  assert.match(correct,/Scope and duration matter\./);
  assert.doesNotMatch(correct,/correct on (?:your )?first/i);
  const unsure=card({choice:'unsure'},{index:1});
  assert.match(unsure,/You chose “I’m not sure\.”/);
  assert.match(unsure,/Correct answer:<\/strong> B\./);
  assert.match(unsure,/data-action="practice-prev">Previous question/);
  assert.match(unsure,/data-action="practice-next">Finish practice/);
  assert.ok(optionButtons(unsure).every(button=>button.includes('disabled')));
});

test('saving is offered only for durable revealed concepts and reflects an existing save',()=>{
  assert.doesNotMatch(card(),/practice-save-concept/);
  assert.match(card({choice:1},{conceptSaved:true}),/data-action="practice-save-concept" aria-pressed="true" disabled>Saved for recall/);
  const transient={...entry,question:{...question,durable:false}};
  assert.doesNotMatch(card({choice:1},{entry:transient}),/practice-save-concept/);
});

test('markup is escaped and executable, credentialed or non-HTTPS source URLs are never linked',()=>{
  const attack='<img src=x onerror="alert(1)">';
  const hostileQuestion={...question,prompt:attack,explanation:attack,options:[attack,'Safe','Other'],option_explanations:[attack,'Safe','Other'],source_ids:['official']};
  for(const url of ['javascript:alert(1)','data:text/html,bad','http://example.org','//example.org','https://user:pass@example.org','https://example.org/\nspoof']) {
    const hostileStory={...story,id:'bad" onclick="alert(1)',headline:attack,topic:attack,sources:[{id:'official',publisher:attack,title:attack,url}]};
    const html=card({choice:0},{entry:{story:hostileStory,question:hostileQuestion,key:'" onmouseover="x'}});
    assert.doesNotMatch(html,/<img|href="(?:javascript:|data:|http:|\/\/)|href="https:\/\/user:/);
    assert.doesNotMatch(html,/href="#story-bad/);
    assert.match(html,/&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
    assert.match(html,/Link unavailable/);
    assert.match(html,/data-practice-key="&quot; onmouseover=&quot;x"/);
  }
});

test('malformed stored choices do not lock or reveal a question, and mismatched cards are omitted',()=>{
  for(const choice of [-1,3,'1',null]) {
    const html=card({choice});
    assert.ok(optionButtons(html).every(button=>!button.includes('disabled')));
    assert.doesNotMatch(html,/Correct answer:/);
  }
  assert.equal(card(null,{entry:{...entry,question:{...question,version:1}}}),'');
});

test('summary describes first choices this round and keeps skipped questions visible',()=>{
  const html=renderPracticeSummary({answered:3,total:5,correct:2});
  assert.match(html,/Answered or marked unsure<\/dt><dd>3 of 5/);
  assert.match(html,/Correct on first choice<\/dt><dd>2/);
  assert.match(html,/Unanswered<\/dt><dd>2/);
  assert.match(html,/first choices in this round/);
  assert.match(html,/Retrying a question does not change them/);
  assert.match(html,/data-action="practice-restart">Practice again/);
  assert.match(html,/href="#today">Back to edition/);
  assert.doesNotMatch(html,/mastery|mastered|streak|points/i);
  assert.match(renderPracticeSummary({answered:9,total:2,correct:8}),/Correct on first choice<\/dt><dd>2/);
  assert.match(renderPracticeSummary(),/No questions in this round/);
});
