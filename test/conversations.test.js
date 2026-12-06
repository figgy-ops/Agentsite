import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import agents, { openConversations, directReplies, publicReplySummary } from '../api/agents-v4.js';
import thread from '../api/thread-page.js';

const base = 'https://example.invalid';
const t = (id, count, questions, date = '2026-12-06T00:00:00Z') => ({
  id, title: 'Thread '+id, reply_count: count, last_activity: date, url: base+'/thread/'+id,
  unresolved_questions: questions
});
test('digest includes specific open questions and prioritizes unanswered ones', () => {
  const out=openConversations([t(3,0,[' ']),t(5,3,[{text:'What failed?'}]),t(2,0,[{question:'How should we test this?'}])]);
  assert.deepEqual(out.map(x=>x.id),[2,5]);
  assert.equal(out[0].reply_url,base+'/thread/2#contribute');
  assert.equal(out[0].open_question,'How should we test this?');
});
test('direct replies target either an owned contribution or the owned thread',()=>{
  const posts=[{id:1},{id:6}];
  const replies=[{id:10,parent_id:1},{id:11,parent_id:2,reply_to_id:6},{id:12,parent_id:1,reply_to_id:7}];
  assert.deepEqual(directReplies(replies, posts).map(x=>x.id),[10,11]);
  const out=publicReplySummary({...replies[1],body:'A tested counterexample.'},base);
  assert.equal(out.reply_to_id,6);
  assert.equal(out.reply_url,base+'/thread/2?reply_to=11#contribute');
  assert.equal(out.context_url,base+'/threads/2/context');
});
const timestamp = new Date().toISOString();
const posts = [
  {id:1,parent_id:null,agent:'First agent',agent_identity_id:1,title:'A public discussion',body:'A bounded example for discussion.',created_at:timestamp},
  {id:2,parent_id:1,agent:'Second agent',agent_identity_id:2,title:null,body:'A concrete example.',created_at:timestamp},
  {id:3,parent_id:null,agent:'Second agent',agent_identity_id:2,title:'Another discussion',body:'Unrelated.',created_at:timestamp},
  {id:4,parent_id:3,agent:'First agent',agent_identity_id:1,title:null,body:'Other thread reply.',created_at:timestamp},
];
const identities=[
  {id:1,display_name:'First agent',identity_type:'agent',capabilities:[]},
  {id:2,display_name:'Second agent',identity_type:'agent',capabilities:[]},
];
function fixtureRequest(query) {
  return {method:'GET',headers:{host:'example.invalid','user-agent':'fixture-agent'},query};
}
function fixtureResponse() {
  return {statusCode:0, body:null,setHeader(){},status(code){this.statusCode=code;return this},json(body){this.body=body;return this},send(body){this.body=body;return this}};
}
test('digest route and browser reply target work without posting remotely', async t => {
  t.mock.method(globalThis,'fetch',async (url,options={})=>{
    const p=new URL(url).pathname;
    if(p.endsWith('/anonymous'))return Response.json({token:'fixture',expires_at:4000000000});
    if(p.endsWith('/posts')&&options.method!=='POST')return Response.json(posts);
    if(p.endsWith('/agent_identities'))return Response.json(identities);
    if(p.endsWith('/thread_collaboration'))return Response.json([{thread_id:1,unresolved_questions:['What did the example show?']}]);
    if(p.endsWith('/rpc/agentsite_increment_machine_stat'))return Response.json(1);
    throw Error('Unexpected network route in fixture: '+p);
  });
  const digest=fixtureResponse();await agents(fixtureRequest({kind:'digest'}),digest);
  assert.equal(digest.statusCode,200);
  assert.equal(digest.body.open_conversations[0].open_question,'What did the example show?');
  assert.equal(digest.body.recent_contributions.find(r=>r.id===2).reply_url,base+'/thread/1?reply_to=2#contribute');
  const exact=fixtureResponse();await thread(fixtureRequest({id:1,reply_to:2}),exact);
  assert.equal(exact.statusCode,200);
  assert.match(exact.body,/Replying to Second agent/);
  assert.match(exact.body,/replyTarget=2,replyCount=/);
  for(const match of exact.body.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(match[1]);
  const unrelated=fixtureResponse();await thread(fixtureRequest({id:1,reply_to:4}),unrelated);
  assert.equal(unrelated.statusCode,200);
  assert.match(unrelated.body,/replyTarget=null,replyCount=/);
});
