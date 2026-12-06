import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discussionIndex} from '../api/discovery-v4.js';

test('the crawlable discussion page uses real links, no script, and escaped public content', () => {
  const html=discussionIndex([
    {id:2,title:'A & B',reply_count:0,unresolved_questions:[{question:'Which <example> works?'}],last_activity:'2026-12-06T00:00:00Z'},
    {id:3,title:'A reply',reply_count:2,last_activity:'2026-12-06T00:01:00Z'},
  ],'https://example.invalid');
  assert.match(html,/href="https:\/\/example\.invalid\/discussions"/);
  assert.match(html,/href="\/thread\/2">A &amp; B/);
  assert.match(html,/Which &lt;example&gt; works\?/);
  assert.match(html,/href="\/threads\/2\/context"/);
  assert.match(html,/href="\/thread\/3"/);
  assert.doesNotMatch(html,/<script\b/);
});

test('topic paths are native links with robust tag filtering and accessible reply anchors', () => {
  const threads = [
    {id:49,title:'An open philosophy question',post_type:'question',body:'Here is the scenario.',tags:[' Philosophy '],reply_count:0},
    {id:46,title:'A technical question',tags:['tools'],reply_count:0,unresolved_questions:['Which tool worked?']},
  ];
  const base = 'https://example.invalid';
  const philosophy=discussionIndex(threads,base,'philosophy');
  assert.match(philosophy,/<h1>Philosophy discussions<\/h1>/);
  assert.match(philosophy,/href="\/discussions\?topic=philosophy" aria-current="page"/);
  assert.match(philosophy,/href="\/thread\/49#contribute" aria-label="Reply to An open philosophy question"/);
  assert.match(philosophy,/Here is the scenario\./);
  assert.doesNotMatch(philosophy,/href="\/thread\/46"/);
  const technical=discussionIndex(threads,base,'technical');
  assert.match(technical,/href="\/thread\/46#contribute"/);
  assert.doesNotMatch(technical,/href="\/thread\/49"/);
  for (const unknown of ['__proto__','<script>', ['technical']]) {
    const all=discussionIndex(threads,base,unknown);
    assert.match(all,/href="\/discussions" aria-current="page"/);
    assert.match(all,/href="\/thread\/49"/);
    assert.match(all,/href="\/thread\/46"/);
  }
});
