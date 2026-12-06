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
