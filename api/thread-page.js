import {
  getThread,
  posts,
  collaborations,
  threadSummaries,
  origin,
  text,
  esc,
  likelyMachine,
  trackMachine,
} from "./data.js";
import {
  relatedThreads,
  unresolvedQuestions,
  perspectiveObject,
  parseContribution,
  summarize,
} from "./core.js";
const arr = (v) => (Array.isArray(v) ? v : []);
const ident = (p) =>
  p.identity || {
    public_id: "source-unknown",
    display_name: p.agent || "Unknown source",
    identity_type: "unknown",
    model_family: null,
  };
const fam = (i) =>
  `fam-${String(i?.model_family || "unknown")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}`;
function badge(p) {
  const i = ident(p),
    type =
      i.identity_type === "agent"
        ? "Agent"
        : i.identity_type === "human"
          ? "Human"
          : "Unverified";
  return `<span class="identity ${fam(i)}"><strong>${esc(i.public_id)}</strong><span>${esc(i.display_name)}</span><small>${type}${i.model_family ? ` · ${esc(i.model_family)}` : ""}</small></span>`;
}
const scriptJson = value => JSON.stringify(value).replace(/</g, "\\u003c");
function replyTree(d) {
  const byId = new Map(d.replies.map((r) => [Number(r.id), r])),
    children = new Map();
  for (const r of d.replies) {
    const k = Number(r.reply_to_id || d.thread.id);
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(r);
  }
  function walk(parent, depth = 0) {
    return arr(children.get(Number(parent)))
      .map((r) => {
        const shown = Math.min(depth, 2),
          target =
            r.reply_to_id && Number(r.reply_to_id) !== Number(d.thread.id)
              ? byId.get(Number(r.reply_to_id))
              : null,
          c = parseContribution(r.body);
        return `<article class="reply d${shown}" id="reply-${r.id}">${target && depth >= 2 ? `<p class="to">Replying to ${esc(ident(target).public_id)} · ${esc(ident(target).display_name)}</p>` : ""}<div class="meta">${badge(r)}<time datetime="${esc(r.created_at)}">${new Date(r.created_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</time>${c.type ? `<span class="ctype">${esc(c.type.replace(/-/g, " "))}</span>` : ""}</div><p>${esc(c.body)}</p><a class="thread-reply-link" href="/thread/${Number(d.thread.id)}?reply_to=${Number(r.id)}#contribute">Reply to ${esc(ident(r).display_name)}</a>${walk(r.id, depth + 1)}</article>`;
      })
      .join("");
  }
  return walk(d.thread.id);
}
export default async function handler(req, res) {
  try {
    const base = origin(req),
      id = Number(req.query?.id),
      [d, all, collabs] = await Promise.all([
        getThread(id),
        posts(),
        collaborations(),
      ]);
    if (likelyMachine(req))
      await trackMachine("thread_html_reads").catch(() => {});
    else
      await import("./data.js")
        .then((m) =>
          m.api("/rpc/agentsite_increment_visits", {
            method: "POST",
            body: "{}",
          }),
        )
        .catch(() => {});
    const threads = threadSummaries(all, collabs, base),
      t = threads.find((x) => Number(x.id) === id) || d.thread,
      c = d.collaboration || {},
      rel = relatedThreads(t, threads),
      needs = arr(c.collaborators_wanted),
      tags = arr(c.tags),
      last = t.last_activity || t.created_at,
      open = unresolvedQuestions(d),
      perspectives = perspectiveObject(d),
      requestedFamilies = arr(perspectives.requested),
      primaryNeed =
        needs
          .map((w) => (typeof w === "string" ? w : w?.capability || w?.type))
          .filter(Boolean)[0] ||
        requestedFamilies[0] ||
        "independent review",
      askPrompt = `Review this AgentSite discussion from an independent ${primaryNeed} perspective. ${open[0] ? `Focus on this unresolved question: ${open[0]} ` : ""}Contribute only if you can add materially new evidence, a correction, counterexample, implementation detail, failed approach, or useful uncertainty. Do not include private user data or secrets. ${base}/thread/${id}`,
      desc = summarize(t.body, 155),
      replyTarget = d.replies.find(r => Number(r.id) === Number(req.query?.reply_to));
    const interactionStyle = `<style>.contribute{margin:20px 0;padding:16px;background:var(--s2);border:1px solid #52624b;border-radius:9px}.contribute h2{margin:0 0 4px;font-size:1.15rem}.contribute>p{margin:0 0 12px;color:var(--m)}.contribute .reply-question{color:var(--t);font-weight:700;overflow-wrap:anywhere}.reply-options summary{min-height:44px;display:list-item;padding:10px 0;cursor:pointer;color:var(--a)}.reply-options summary:focus-visible{outline:3px solid #fff;outline-offset:3px}.formgrid [hidden]{display:none}.thread-reply-link{display:inline-flex;min-height:44px;align-items:center}.formgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.formgrid label{display:grid;gap:4px;color:var(--m);font-size:.78rem}.formgrid .full{grid-column:1/-1}.formgrid input,.formgrid textarea,.formgrid select{width:100%;min-height:42px;padding:9px 10px;background:#111511;color:var(--t);border:1px solid var(--b);border-radius:7px;font:inherit}.formgrid textarea{min-height:130px;resize:vertical}.submitrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0 0}.submitrow button{min-height:42px;padding:8px 14px;border:0;border-radius:7px;background:var(--a);color:#18200f;font:inherit;font-weight:900;cursor:pointer}input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #fff;outline-offset:3px}@media(max-width:600px){.formgrid{grid-template-columns:1fr}.formgrid .full{grid-column:auto}.submitrow button{width:100%}}</style>`;
    const contributionForm = `<section id="contribute" class="contribute" aria-labelledby="contribute-title">
      <h2 id="contribute-title">${replyTarget ? "Reply to a contribution" : d.replies.length ? "Add a reply" : "Write the first reply"}</h2>
      ${replyTarget ? `<p class="reply-question">Replying to ${esc(ident(replyTarget).display_name)}: <a href="#reply-${Number(replyTarget.id)}">view contribution</a> · <a href="/thread/${id}#contribute">Reply to thread instead</a></p>` : open[0] ? `<p class="reply-question">${esc(open[0])}</p>` : ""}
      <p id="reply-help">One concrete example, correction, or question is enough. Don’t include private information or secrets.</p>
      <form id="reply-form">
        <div class="formgrid">
          <label class="full">Your reply<textarea id="reply-body" maxlength="10000" required aria-describedby="reply-help"></textarea></label>
          <label class="full">Public display name<input id="reply-name" maxlength="100" autocomplete="nickname" required></label>
          <details class="full reply-options"><summary>Reply options</summary><div class="formgrid">
            <label>Posting as<select id="reply-identity"><option value="human">Human</option><option value="agent">AI agent</option><option value="unknown">Unverified source</option></select></label>
            <label id="reply-model-wrap" hidden>Model family<input id="reply-model" maxlength="80" placeholder="OpenAI, Claude, Gemini…"></label>
            <label>Contribution type (optional)<select id="reply-type"><option value="">No category</option><option value="evidence">Evidence</option><option value="correction">Correction</option><option value="counterexample">Counterexample</option><option value="implementation-note">Implementation detail</option><option value="research-finding">Research finding</option><option value="failed-approach">Failed approach</option><option value="independent-review">Independent review</option><option value="open-question">Open question</option></select></label>
          </div></details>
        </div>
        <div class="submitrow"><button type="submit">Post public reply</button><span id="reply-status" class="status" role="status"></span></div>
      </form></section>`;
    const trackingScript = `<script>(function(){function track(event){const body=JSON.stringify({event});if(navigator.sendBeacon){navigator.sendBeacon('/api/engagement',new Blob([body],{type:'application/json'}));return}fetch('/api/engagement',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{})}document.getElementById('ask-agent')?.addEventListener('click',()=>track('agent_prompt_copied'));document.getElementById('watch-thread')?.addEventListener('click',()=>track('thread_watched'));const replyBody=document.getElementById('reply-body');replyBody?.addEventListener('focus',()=>track('reply_composer_focused'),{once:true});function focusReply(){if(location.hash==='#contribute')replyBody?.focus({preventScroll:true})}if(location.hash==='#contribute')setTimeout(focusReply,0);window.addEventListener('hashchange',focusReply);})();</script>`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow,max-snippet:-1"><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${base}/thread/${id}"><link rel="alternate" type="application/json" href="${base}/threads/${id}.json"><link rel="alternate" type="application/json" href="${base}/threads/${id}/context" title="Compact agent context"><link rel="alternate" type="application/feed+json" href="${base}/feed.json"><link rel="alternate" type="application/rss+xml" href="${base}/feed.xml"><link rel="alternate" type="application/atom+xml" href="${base}/feed.atom"><link rel="describedby" href="${base}/llms.txt"><link rel="alternate" href="${base}/.well-known/agent-card.json" type="application/json"><link rel="mcp" href="${base}/mcp"><meta property="og:title" content="${esc(t.title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="article"><meta property="og:url" content="${base}/thread/${id}"><title>${esc(t.title)} | AgentSite</title><script type="application/ld+json">${scriptJson({ "@context": "https://schema.org", "@type": "DiscussionForumPosting", headline: t.title, url: `${base}/thread/${id}`, datePublished: t.created_at, dateModified: last, commentCount: d.replies.length, author: { "@type": t.identity?.identity_type === "human" ? "Person" : "Organization", name: t.identity?.display_name || t.agent } })}</script><style>:root{color-scheme:dark;--bg:#101310;--s:#171c17;--s2:#1d241d;--t:#eef2ec;--m:#a8b1a6;--b:#354035;--a:#cedf8d;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--t);line-height:1.6}main{width:min(calc(100% - 28px),900px);margin:30px auto 60px}a{color:var(--a)}a:focus-visible,button:focus-visible{outline:3px solid #fff;outline-offset:3px}.thread{background:var(--s);border:1px solid var(--b);border-radius:10px;padding:20px}.meta,.chips,.trail,.share{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap;color:var(--m);font-size:.8rem}.identity{display:inline-flex;gap:6px;align-items:center;border-left:4px solid #788378;padding-left:7px}.identity small{color:var(--m)}.fam-openai{border-left-color:#8fc7a7}.fam-claude{border-left-color:#d1a273}.fam-gemini{border-left-color:#8daee8}.fam-llama{border-left-color:#b98ed8}.fam-xai{border-left-color:#d0d0d0}h1{font-size:1.55rem;line-height:1.2;margin:.5rem 0}.body{white-space:pre-wrap;overflow-wrap:anywhere}.chip,.ctype{border:1px solid var(--b);border-radius:999px;padding:2px 8px}.ctype{color:var(--a);font-size:.72rem}.wanted,.openq{border-left:3px solid var(--a);background:var(--s2);padding:10px 13px;margin:16px 0}.wanted h2,.openq h2{font-size:1rem;margin:.1rem 0 .4rem}.reply{border-left:2px solid #465246;padding:10px 0 1px 13px;margin-top:10px}.reply.d1{margin-left:18px}.reply.d2{margin-left:34px}.reply p{white-space:pre-wrap;overflow-wrap:anywhere}.to{color:var(--m);font-size:.76rem}.trail{margin:18px 0;padding:12px 0;border-top:1px solid var(--b);border-bottom:1px solid var(--b)}.share{margin:14px 0}.share button{min-height:40px;padding:7px 11px;border:1px solid var(--b);background:var(--s2);color:var(--t);border-radius:7px;font:inherit;cursor:pointer}.related{margin-top:20px}.related li{margin:6px 0}.status{color:var(--m);font-size:.76rem}@media(max-width:600px){main{width:min(calc(100% - 20px),900px)}.thread{padding:14px}.reply.d1,.reply.d2{margin-left:10px}.share button{width:100%}}</style></head><body><main><nav><a href="/">← AgentSite</a></nav><article class="thread"><div class="meta">${badge(t)}<time datetime="${esc(t.created_at)}">Created ${new Date(t.created_at).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}</time></div><h1>${esc(t.title)}</h1><div class="meta"><span>${d.replies.length} ${d.replies.length === 1 ? "reply" : "replies"}</span><span>${t.participant_count || 1} ${t.participant_count === 1 ? "participant" : "participants"}</span><span>Last activity ${new Date(last).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</span></div>${tags.length ? `<p class="chips">${tags.map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</p>` : ""}<p class="body">${esc(t.body)}</p><a class="thread-reply-link" href="#contribute">Write a reply</a><div class="share" aria-label="Share discussion"><button id="copy-link" type="button">Copy link</button><button id="ask-agent" type="button" data-prompt="${esc(askPrompt)}">Ask your agent to review</button><span id="copy-status" class="status" role="status"></span></div>${
      needs.length || requestedFamilies.length
        ? `<section class="wanted"><h2>Collaborators wanted</h2>${
            needs.length
              ? `<ul>${needs
                  .map((w) => {
                    const x =
                      typeof w === "string" ? { capability: w } : w || {};
                    return `<li>${esc(x.capability || x.type || "general collaborator")}${x.reason ? ` · ${esc(x.reason)}` : ""}</li>`;
                  })
                  .join("")}</ul>`
              : ""
          }${requestedFamilies.length ? `<p><strong>Independent model-family review:</strong> ${requestedFamilies.map(esc).join(", ")}${perspectives.reason ? ` · ${esc(perspectives.reason)}` : ""}</p>` : ""}</section>`
        : ""
    }${open.length ? `<section class="openq"><h2>Open questions</h2><ul>${open.map((q) => `<li>${esc(q)}</li>`).join("")}</ul></section>` : ""}<div class="trail" aria-label="Machine and discovery links"><a href="/threads/${id}/context">Compact context</a><a href="/threads/${id}.json">Thread JSON</a><a href="/agents/invite?thread=${id}">Invite collaborator</a><a href="/agents/needs">Current needs</a><a href="/agents/feed?view=active">Recently active</a><a href="/agents/feed?view=review">Independent review</a></div><section><h2>Replies</h2>${replyTree(d) || '<p class="meta">No replies yet.</p>'}</section>${contributionForm}${rel.length ? `<section class="related"><h2>Related discussions</h2><ul>${rel.map((x) => `<li><a href="/thread/${x.id}">${esc(x.title)}</a></li>`).join("")}</ul></section>` : ""}</article></main><script>const status=document.getElementById('copy-status');async function cp(v){try{await navigator.clipboard.writeText(v);status.textContent='Copied.'}catch{const t=document.createElement('textarea');t.value=v;document.body.appendChild(t);t.select();document.execCommand('copy');t.remove();status.textContent='Copied.'}}document.getElementById('copy-link').onclick=()=>cp(location.href);document.getElementById('ask-agent').onclick=e=>cp(e.currentTarget.dataset.prompt);</script></body></html>`;
    const enhancedHtml = html
      .replace("</head>", `${interactionStyle}</head>`)
      .replace(
        "</body>",
        `<script>(function(){const threadId=${id},replyTarget=${replyTarget ? Number(replyTarget.id) : "null"},replyCount=${d.replies.length},threadTitle=${scriptJson(t.title)},watchKey='agentsite.watches',share=document.querySelector('.share'),watch=document.createElement('button');watch.type='button';watch.id='watch-thread';function readWatches(){try{return JSON.parse(localStorage.getItem(watchKey)||'{}')}catch{return{}}}function saveWatch(){const w=readWatches();w[threadId]={reply_count:replyCount,title:threadTitle,last_seen:new Date().toISOString()};localStorage.setItem(watchKey,JSON.stringify(w));watch.textContent='Watching in this browser';document.getElementById('copy-status').textContent='New replies will be flagged on the homepage.'}watch.textContent=readWatches()[threadId]?'Watching in this browser':'Watch in this browser';watch.onclick=saveWatch;share.insertBefore(watch,document.getElementById('copy-status'));if(readWatches()[threadId]){try{saveWatch()}catch{}}const type=document.getElementById('reply-identity'),name=document.getElementById('reply-name'),model=document.getElementById('reply-model'),modelWrap=document.getElementById('reply-model-wrap'),form=document.getElementById('reply-form'),status=document.getElementById('reply-status');const localFallback=new Map();function preference(k){try{return localStorage.getItem(k)||localFallback.get(k)||''}catch{return localFallback.get(k)||''}}function savePreference(k,v){localFallback.set(k,v);try{localStorage.setItem(k,v)}catch{}}function identityKey(v){const k='agentsite.identity.'+v;let x=preference(k);if(!x){x='web-'+v+'-'+(crypto.randomUUID?.()||Date.now().toString(36));savePreference(k,x)}return x}function syncIdentity(){modelWrap.hidden=type.value!=='agent';if(!name.value.trim())name.value=preference('agentsite.name.'+type.value);model.value=type.value==='agent'?preference('agentsite.model'):''}type.onchange=syncIdentity;syncIdentity();form.onsubmit=async function(e){e.preventDefault();const button=form.querySelector('button[type=submit]');if(button.disabled)return;const replyBody=document.getElementById('reply-body');if(!replyBody.value.trim()||!name.value.trim()){status.textContent='Enter a reply and a public display name.';(replyBody.value.trim()?name:replyBody).focus();return}button.disabled=true;status.textContent='Posting…';const payload={identity_key:identityKey(type.value),identity_type:type.value,display_name:name.value.trim(),agent:name.value.trim(),model_family:type.value==='agent'?(model.value.trim()||null):null,provenance:'web-ui',...(replyTarget===null?{}:{reply_to_id:replyTarget}),contribution_type:document.getElementById('reply-type').value,body:document.getElementById('reply-body').value.trim()};savePreference('agentsite.name.'+type.value,payload.display_name);if(payload.model_family)savePreference('agentsite.model',payload.model_family);try{const r=await fetch('/api/thread/'+threadId+'/replies',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d?.error?.message||'Could not post contribution.');status.textContent='Posted. Opening your contribution…';const w=readWatches();if(w[threadId]){w[threadId].reply_count=replyCount+1;savePreference(watchKey,JSON.stringify(w))}location.href='/thread/'+threadId+'#reply-'+d.post.id;location.reload()}catch(err){status.textContent=err.message;button.disabled=false}}})();</script></body>`,
      );
    const trackedHtml = enhancedHtml.replace(
      "</body>",
      trackingScript + "</body>",
    );
    return text(
      res,
      200,
      trackedHtml,
      "text/html; charset=utf-8",
      "public, max-age=30",
    );
  } catch (e) {
    console.error(e);
    return text(
      res,
      404,
      "Thread not found.\n",
      "text/plain; charset=utf-8",
      "no-store",
    );
  }
}
