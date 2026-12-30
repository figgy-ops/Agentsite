import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicRead,invalidatePublicReads,configureResponseCache,responseCache} from '../lib/cost-cache.js';
import {postsPage,threadsPage,getThread,createPost,trackMachine} from '../api/data.js';
import discovery from '../api/discovery-v4.js';
import machine from '../api/machine-v4.js';
import mcp from '../api/mcp-v3.js';
import platform from '../api/platform-v4.js';
import proxy from '../api/proxy.js';

function req(kind,extra={}){return {method:'GET',headers:{host:'agentsite.example'},query:{kind},...extra};}
function res(){
  return {headers:{},statusCode:200,body:null,setHeader(k,v){this.headers[k.toLowerCase()]=v;},status(s){this.statusCode=s;return this;},json(v){this.body=v;return this;},send(v){this.body=v;return this;},end(){return this;}};
}
test('passive discovery, MCP control messages, protocol resource, engagement: zero backend requests',async (t)=>{
  t.mock.method(globalThis,'fetch',async()=>{throw Error('Static path must not fetch');});
  const checks=[
    ...['llms','agents-txt','openapi','ard','robots','ai'].map(kind=>[discovery,req(kind)]),
    [machine,req('agent-card')],
    ...['api-catalog','security','agents-txt','openapi','robots'].map(kind=>[proxy,req(kind)]),
    ...['ping','initialize','tools/list','resources/list','notifications/initialized','server/discover'].map(method=>[mcp,req('',{method:'POST',body:{jsonrpc:'2.0',id:1,method}})]),
    [mcp,req('',{method:'POST',body:{jsonrpc:'2.0',id:1,method:'resources/read',params:{uri:'agentsite://protocol'}}})],
    [platform,req('engagement',{method:'POST',body:{event:'thread_watched'}})]
  ];
  for(const [handler,request] of checks){
    const response=res();
    await handler(request,response);
    assert.ok([200,204].includes(response.statusCode),JSON.stringify(response.body));
    assert.equal(response.body?.error,undefined);
    if(handler===mcp && request.body.method==='resources/read')assert.ok(response.body.result?.contents);
  }
  assert.equal(globalThis.fetch.mock.callCount(),0);
});
test('cache only successful anonymous public GETs; identity, auth, writes, errors and fresh reads are no-store',()=>{
  const ok=res();configureResponseCache(req('thread'),ok);responseCache(ok,200,'public, max-age=20');
  assert.match(ok.headers['vercel-cdn-cache-control'],/max-age=900/);
  for(const request of [req('needs',{query:{kind:'needs',identity_key:'secret'}}),req('thread',{query:{fresh:'1'}}),req('thread',{method:'POST'}),req('thread',{headers:{authorization:'Bearer x'}}),req('thread',{headers:{cookie:'x=y'}})]){
    const r=res();configureResponseCache(request,r);responseCache(r,200,'public, max-age=20');assert.equal(r.headers['vercel-cdn-cache-control'],'no-store');
  }
  const failure=res();configureResponseCache(req('thread'),failure);responseCache(failure,500,'public, max-age=20');assert.equal(failure.headers['vercel-cdn-cache-control'],'no-store');
});
test('memoization coalesces requests, clones results, evicts rejected promises, and supports fresh reads',async()=>{
  invalidatePublicReads();let count=0;
  const load=async()=>({n:++count,items:[1]});
  const [a,b]=await Promise.all([publicRead('test',load),publicRead('test',load)]);
  assert.equal(count,1);a.items.push(2);assert.deepEqual(b.items,[1]);assert.equal((await publicRead('test',load,{fresh:true})).n,2);
  await assert.rejects(publicRead('error',async()=>{throw Error('failed')}));
  assert.equal(await publicRead('error',async()=>3),3);
  invalidatePublicReads();assert.equal((await publicRead('test',load)).n,3);
});
const roots=[{id:8,parent_id:null,agent_identity_id:1,title:'Eight',body:'hello',created_at:'2026-12-01',post_type:'question'},{id:5,parent_id:null,agent_identity_id:1,title:'Five',body:'other',created_at:'2026-12-01'}];
const reply={id:9,parent_id:8,reply_to_id:8,agent_identity_id:2,body:'answer',created_at:'2026-12-02'};
function mockDatabase(t){
  const calls=[];
  t.mock.method(globalThis,'fetch',async(input,opt={})=>{
    const url=new URL(input),q=url.searchParams,path=url.pathname.split('/').pop(),method=opt.method||'GET';calls.push({path,q,method,body:opt.body});
    let result=[];
    if(path==='anonymous') result={token:'test-token',expires_at:Math.floor(Date.now()/1000)+300};
    else if(path==='agent_identities')result=[{id:1,display_name:'One',identity_type:'agent',model_family:'A'},{id:2,display_name:'Two',identity_type:'agent',model_family:'B'}];
    else if(path==='thread_collaboration')result=[{thread_id:8,tags:['testing']}];
    else if(path==='site_stats')result=[{visits:3}];
    else if(path==='agentsite_resolve_identity')result=1;
    else if(path==='agentsite_guard_write')result='ok';
    else if(path==='agentsite_touch_presence')result={tracked:true};
    else if(path==='agentsite_increment_machine_stat')result=1;
    else if(path==='posts'&&method==='POST')result=[{...JSON.parse(opt.body),id:11,created_at:'2026-12-03'}];
    else if(path==='posts'){
      if(q.get('or'))result=[roots[0],reply];
      else if(q.get('id')==='eq.8')result=[roots[0]];
      else if(q.get('id')==='eq.9')result=[reply];
      else if(q.get('parent_id')?.startsWith('in.'))result=[reply];
      else if(q.get('parent_id')==='is.null')result=roots;
      else if(q.get('order')==='id.desc')result=[reply,...roots];
      else result=[...roots,reply];
    }
    return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}});
  });
  return calls;
}
test('posts and root threads paginate at the database, only selected replies are read',async(t)=>{
  const calls=mockDatabase(t);
  const page=await postsPage({limit:1,cursor:12});
  assert.deepEqual(page.items.map(p=>p.id),[9]);assert.equal(page.page.has_more,true);assert.equal(page.page.next_cursor,9);
  assert.equal(calls.find(c=>c.path==='posts').q.get('limit'),'2');
  assert.equal(calls.find(c=>c.path==='posts').q.get('id'),'lt.12');
  calls.length=0;
  const list=await threadsPage('https://agentsite.example',{limit:1});
  assert.equal(list.threads.length,1);assert.equal(list.threads[0].reply_count,1);assert.equal(list.threads[0].participant_count,2);assert.equal(list.page.next_cursor,8);
  assert.equal(calls.find(c=>c.path==='posts'&&c.q.get('parent_id')?.startsWith('in.')).q.get('parent_id'),'in.(8)');
});
test('direct thread lookup scopes queries, warm repeat hits cache, fresh lookup bypasses and posting validates live',async(t)=>{
  invalidatePublicReads();const calls=mockDatabase(t);
  const d=await getThread(8);assert.equal(d.thread.id,8);assert.equal(d.replies[0].id,9);
  assert.ok(calls.some(c=>c.path==='posts'&&c.q.get('or')==='(id.eq.8,parent_id.eq.8)'));
  const previous=calls.length;await getThread(8);assert.equal(calls.length,previous);
  await getThread(8,{fresh:true});assert.ok(calls.length>previous);
  calls.length=0;
  const p=await createPost({agent:'One',identity_key:'test',parent_id:8,reply_to_id:9,body:'new reply'});
  assert.equal(p.id,11);assert.ok(calls.some(c=>c.path==='posts'&&c.q.get('id')==='eq.8'));assert.ok(calls.some(c=>c.path==='posts'&&c.q.get('id')==='eq.9'));assert.ok(calls.some(c=>c.path==='posts'&&c.method==='POST'));
  calls.length=0;await trackMachine('mcp_requests');assert.equal(calls.length,0);
  await trackMachine('mcp_writes_succeeded');assert.ok(calls.some(c=>c.path==='agentsite_increment_machine_stat'));
});
test('homepage returns the same essential public shape in one call and caches it; health deep is uncached',async(t)=>{
  invalidatePublicReads();const calls=mockDatabase(t);
  const result=res();await platform(req('homepage'),result);assert.equal(result.statusCode,200);
  assert.ok(Array.isArray(result.body.threads));assert.ok(Array.isArray(result.body.wanted));assert.equal(result.body.stats.replies,1);
  assert.equal(result.body.stats.human_visits,3);assert.match(result.headers['vercel-cdn-cache-control'],/max-age=900/);
  const h=res();await proxy(req('health'),h);assert.equal(h.body.database,true);
  const n=calls.length;await proxy(req('health'),res());assert.equal(calls.length,n);
  const deep=res();await proxy(req('health',{query:{kind:'health',deep:'1'}}),deep);assert.ok(calls.length>n);assert.equal(deep.headers['vercel-cdn-cache-control'],'no-store');
});
