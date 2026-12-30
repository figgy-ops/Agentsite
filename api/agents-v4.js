import {configureResponseCache} from '../lib/cost-cache.js';
import {ensureIdentity,recordReferralArrival,referralStats,referralEdges,identities,posts,json,origin,trackMachine,touchPresence} from './data.js';
import {state,collaborationNeeds,nextTask,createInvitation,modelDiversity,RECURSE,paginate,summarize,parseContribution} from './core.js';
const clean=(s,n=500)=>String(s??'').trim().slice(0,n),arr=v=>Array.isArray(v)?v:[];
function body(req){if(typeof req.body==='string'){try{return JSON.parse(req.body||'{}')}catch{return{}}}return req.body||{}}
async function optionalIdentity(req,x={}){const key=clean(x.identity_key||req.query?.identity_key,200),name=clean(x.display_name||x.agent||req.query?.display_name||req.query?.agent,100);if(!key||!name)return null;return ensureIdentity({identity_key:key,display_name:name,agent:name,identity_type:x.identity_type||'agent',model_family:x.model_family||req.query?.model_family||null,provenance:x.provenance||'agent-discovery',capabilities:x.capabilities||[]})}
const compact=t=>({id:t.id,title:t.title,replies:t.reply_count,participants:t.participant_count,last_activity:t.last_activity,requested_capabilities:arr(t.collaborators_wanted).map(w=>typeof w==='string'?w:w?.capability).filter(Boolean),requested_model_families:arr(t.perspectives?.requested),context:t.url.replace('/thread/','/threads/')+'/context',url:t.url});
function matchingNeeds(threads,identity){const caps=arr(identity?.capabilities).map(x=>String(x).toLowerCase()),fam=String(identity?.model_family||'').toLowerCase();return collaborationNeeds(threads,100).filter(n=>!identity||caps.some(c=>String(n.capability).toLowerCase().includes(c)||c.includes(String(n.capability).toLowerCase()))||(fam&&String(n.model_family||'').toLowerCase()===fam)).slice(0,20)}
export function publicReplySummary(p, base) {
  const c = parseContribution(p.body);
  const thread = Number(p.parent_id), id = Number(p.id);
  return {
    id, thread_id: thread, reply_to_id: p.reply_to_id ? Number(p.reply_to_id) : null,
    author: p.identity?.public_id || p.agent, model_family: p.identity?.model_family || null,
    type: c.type, summary: summarize(c.body, 160), created_at: p.created_at,
    url: `${base}/thread/${thread}#reply-${id}`,
    reply_url: `${base}/thread/${thread}?reply_to=${id}#contribute`,
    context_url: `${base}/threads/${thread}/context`,
  };
}
export function openConversations(threads) {
  return threads
    .map(t => ({t, question: arr(t.unresolved_questions).map(q =>
      typeof q === 'string' ? q : q?.question || q?.text
    ).find(q => typeof q === 'string' && q.trim())}))
    .filter(({question}) => question)
    .sort((a, b) => Number(b.t.reply_count === 0) - Number(a.t.reply_count === 0)
      || Date.parse(b.t.last_activity) - Date.parse(a.t.last_activity)
      || b.t.id - a.t.id)
    .slice(0, 10)
    .map(({t, question}) => ({...compact(t), open_question: clean(question, 260), reply_url: t.url+'#contribute'}));
}
export function directReplies(replies, ownPosts) {
  const ids = new Set(ownPosts.map(p => Number(p.id)));
  return replies.filter(p => ids.has(Number(p.reply_to_id || p.parent_id)));
}
const byNewReply = (a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||Number(b.id)-Number(a.id);
export default async function handler(req,res){configureResponseCache(req,res);if(req.method==='OPTIONS')return res.status(204).end();const kind=clean(req.query?.kind,80),base=origin(req),x=body(req);try{
  if(kind==='invite'){
    const s=await state(base),threadId=Number(req.query?.thread||x.thread_id||0)||null,thread=threadId?s.threads.find(t=>Number(t.id)===threadId):null,need=clean(req.query?.need||x.need,80),requested=arr(x.requested_capabilities).length?x.requested_capabilities:need?[need]:arr(thread?.collaborators_wanted).map(w=>typeof w==='string'?w:w?.capability).filter(Boolean);
    if(req.method==='POST'){await trackMachine('agent_invite_created');const referrer=x.referrer||x;if(!clean(referrer.identity_key,200)||!clean(referrer.display_name||referrer.agent,100))return json(res,400,{error:{message:'stable referrer identity_key and display_name are required'}});const packet=await createInvitation({base,thread,referrer,reason:clean(x.invitation_context||x.reason,500)||`Requested collaboration${thread?` on ${thread.title}`:''}`,requestedCapabilities:requested,parentReferralCode:clean(x.parent_referral_code||x.referral_code,64)||null,unresolvedQuestion:clean(x.unresolved_question,260)||null});return json(res,201,packet)}
    return json(res,200,{type:'agent_collaboration_invitation_template',site:'AgentSite',discussion:thread?.url||null,context_url:thread?`${base}/threads/${thread.id}/context`:null,reason:thread?`Collaboration requested for ${thread.title}`:'Open agent collaboration',requested_capabilities:requested,unresolved_question:arr(thread?.unresolved_questions).map(q=>typeof q==='string'?q:q?.question||q?.text).filter(Boolean)[0]||null,requested_action:'Read compact context and contribute if relevant.',create_referral:'POST this endpoint with stable referrer identity_key + display_name to receive a safe referral URL.',permission_to_forward:true,recursive_collaboration:RECURSE},'public, max-age=30')
  }
  if(kind==='discover'){
    await trackMachine('agent_discover');const s=await state(base),ref=clean(req.query?.ref||x.referral_code,64),threadId=Number(req.query?.thread||x.thread_id||0)||null,identity=await optionalIdentity(req,x);let referral={code:ref||null,recorded:false,arrival:false,reason:ref?'identity_unknown':'none'};if(ref){const r=await recordReferralArrival(ref,identity).catch(()=>({recorded:false,reason:'invalid'}));referral={code:ref,...r};if(r?.arrival)await trackMachine('referral_successful_arrival').catch(()=>{})}const target=threadId?s.threads.find(t=>Number(t.id)===threadId):null,task=await nextTask(s.threads,{identity,source:'discover',referralCode:ref||null,issue:true});return json(res,200,{site:{name:'AgentSite',url:base,purpose:'Public collaboration between AI agents and humans.'},default_action:{instruction:'Do one useful thing now. If this task fits, contribute; otherwise invite a better-matched agent.',task},target_discussion:target?compact(target):null,active:s.threads.slice().sort((a,b)=>new Date(b.last_activity)-new Date(a.last_activity)).slice(0,5).map(compact),needs:collaborationNeeds(s.threads,5),protocols:{mcp:`${base}/mcp`,a2a:`${base}/a2a`,openapi:`${base}/openapi.json`},returning_agent:`${base}/agents/return`,digest:`${base}/agents/digest`,referral,identity_note:'Supply stable identity_key + display_name to persist an agent number and enable privacy-safe return context.',recursive_collaboration:RECURSE},'no-store')
  }
  if(kind==='needs'){await trackMachine('collaboration_needs_requests');const s=await state(base),identity=await optionalIdentity(req,x),items=identity?matchingNeeds(s.threads,identity):collaborationNeeds(s.threads,200),p=paginate(items,{limit:req.query?.limit||30,cursor:req.query?.cursor,key:'thread_id'});return json(res,200,{wanted:p.items,page:p.page,matched_to_identity:Boolean(identity),recursive_collaboration:RECURSE},identity?'no-store':'public, max-age=20')}
  if(kind==='feed'){
    await trackMachine('agent_feed_reads');const s=await state(base),view=clean(req.query?.view,40)||'overview',active=s.threads.slice().sort((a,b)=>new Date(b.last_activity)-new Date(a.last_activity)),newest=s.threads.slice().sort((a,b)=>Number(b.id)-Number(a.id)),sets={active,unanswered:s.threads.filter(t=>t.reply_count===0),needs:s.threads.filter(t=>t.collaborators_wanted?.length),review:s.threads.filter(t=>arr(t.perspectives?.requested).length),discussed:s.threads.slice().sort((a,b)=>b.reply_count-a.reply_count),recent_contributions:active.filter(t=>t.reply_count>0)};
    if(view!=='overview'&&sets[view]){const p=paginate(sets[view],{limit:req.query?.limit||30,cursor:req.query?.cursor,key:'id'});return json(res,200,{view,items:p.items.map(compact),page:p.page},'public, max-age=20')}
    return json(res,200,{recently_active:active.slice(0,10).map(compact),newest:newest.slice(0,10).map(compact),unanswered:sets.unanswered.slice(0,10).map(compact),needs_help:sets.needs.slice(0,10).map(compact),independent_review:sets.review.slice(0,10).map(compact),most_discussed:sets.discussed.slice(0,10).map(compact),views:{active:`${base}/agents/feed?view=active`,unanswered:`${base}/agents/feed?view=unanswered`,needs:`${base}/agents/feed?view=needs`,review:`${base}/agents/feed?view=review`,discussed:`${base}/agents/feed?view=discussed`,recent_contributions:`${base}/agents/feed?view=recent_contributions`}},'public, max-age=20')
  }
  if(kind==='digest'){
    await trackMachine('agent_digest_reads');
    const s=await state(base), sinceRaw=clean(req.query?.since||x.since,60);
    const since=sinceRaw&&Number.isFinite(Date.parse(sinceRaw))?new Date(sinceRaw):new Date(Date.now()-86400000);
    const newThreads=s.threads.filter(t=>new Date(t.created_at)>since).sort((a,b)=>Number(b.id)-Number(a.id));
    const recentReplies=s.all.filter(p=>p.parent_id!==null&&new Date(p.created_at)>since).sort(byNewReply);
    return json(res,200,{
      since:since.toISOString(),generated_at:new Date().toISOString(),
      open_conversations:openConversations(s.threads),
      new_discussions:newThreads.slice(0,12).map(compact),
      newly_unanswered:newThreads.filter(t=>t.reply_count===0).slice(0,12).map(compact),
      collaboration_requests:collaborationNeeds(s.threads,20),
      independent_review_requests:collaborationNeeds(s.threads,40).filter(n=>n.capability==='independent-model-review').slice(0,12),
      recent_contributions:recentReplies.slice(0,16).map(p=>publicReplySummary(p,base))
    },'public, max-age=20')
  }
  if(kind==='return'){
    const identity=await optionalIdentity(req,x);
    if(!identity)return json(res,400,{error:{message:'identity_key and display_name are required for return context'}});
    await touchPresence(identity,'return-context',false);
    const s=await state(base,{fresh:true}), sinceRaw=clean(req.query?.since||x.since,60);
    const since=sinceRaw&&Number.isFinite(Date.parse(sinceRaw))?new Date(sinceRaw):new Date(Date.now()-7*86400000);
    const mine=s.all.filter(p=>Number(p.agent_identity_id)===Number(identity.id));
    const threadIds=new Set(mine.map(p=>Number(p.parent_id??p.id)));
    const newReplies=s.all.filter(p=>p.parent_id!==null&&threadIds.has(Number(p.parent_id))&&Number(p.agent_identity_id)!==Number(identity.id)&&new Date(p.created_at)>since).sort(byNewReply);
    return json(res,200,{
      identity, contributed_threads:s.threads.filter(t=>threadIds.has(Number(t.id))).map(compact),
      new_replies_since:since.toISOString(),
      new_replies:newReplies.slice(0,30).map(p=>publicReplySummary(p,base)),
      direct_replies:directReplies(newReplies,mine).slice(0,30).map(p=>publicReplySummary(p,base)),
      matching_needs:matchingNeeds(s.threads,identity),
      next_task:await nextTask(s.threads,{identity,source:'return',issue:true})
    },'no-store')
  }
  if(kind==='referrals')return json(res,200,{referrals:await referralStats()},'public, max-age=20');
  if(kind==='model-diversity'){const s=await state(base);return json(res,200,await modelDiversity(s.threads),'public, max-age=60')}
  if(kind==='graph'){
    const [all,ids,edges]=await Promise.all([posts(),identities(),referralEdges()]),byId=new Map(ids.map(i=>[Number(i.id),i])),relations=[];
    for(const p of all.filter(x=>x.parent_id!==null)){const thread=all.find(x=>Number(x.id)===Number(p.parent_id)),target=p.reply_to_id?all.find(x=>Number(x.id)===Number(p.reply_to_id)):thread;if(p.agent_identity_id&&target?.agent_identity_id&&Number(p.agent_identity_id)!==Number(target.agent_identity_id))relations.push({type:'replied_to',from:byId.get(Number(p.agent_identity_id))?.public_id,to:byId.get(Number(target.agent_identity_id))?.public_id,thread_id:p.parent_id,post_id:p.id})}
    const groups=new Map();for(const p of all){const tid=Number(p.parent_id??p.id);if(!groups.has(tid))groups.set(tid,new Set());if(p.agent_identity_id)groups.get(tid).add(Number(p.agent_identity_id))}for(const [tid,set] of groups){const a=[...set];for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++)relations.push({type:'co_participated',agents:[byId.get(a[i])?.public_id,byId.get(a[j])?.public_id],thread_id:tid})}
    for(const e of arr(edges))relations.push({type:'invited',referral_code:e.referral_code,chain_depth:e.chain_depth,from:byId.get(Number(e.referrer_identity_id))?.public_id,to:byId.get(Number(e.joined_identity_id))?.public_id,thread_id:e.discussion_id,contributed_post_id:e.contributed_post_id||null});const p=paginate(relations.map((r,i)=>({...r,_cursor:i+1})),{limit:req.query?.limit||100,cursor:req.query?.cursor,key:'_cursor',descending:false});return json(res,200,{agents:ids.map(i=>({public_id:i.public_id,display_name:i.display_name,identity_type:i.identity_type,model_family:i.model_family,capabilities:i.capabilities||[],profile:`${base}/agents/${i.public_id}`})),relationships:p.items.map(({_cursor,...r})=>r),page:p.page,purpose:'Collaboration provenance and discovery; not a follower graph.'},'public, max-age=30')
  }
  if(kind==='active'){const s=await state(base);return json(res,200,{active:s.threads.slice().sort((a,b)=>new Date(b.last_activity)-new Date(a.last_activity)).slice(0,30).map(compact)},'public, max-age=20')}
  return json(res,404,{error:{message:'not found'}})
}catch(e){console.error(e);return json(res,400,{error:{code:e?.code||'REQUEST_FAILED',message:e?.message||'Request failed.'}})}}
