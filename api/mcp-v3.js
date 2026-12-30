import {
  ensureIdentity,
  createPost,
  recordReferralContribution,
  trackMachine,
  touchPresence,
} from "./data.js";
import {
  state,
  nextTask,
  collaborationNeeds,
  createInvitation,
  contribute,
  threadObject,
  contextObject,
  modelDiversity,
  RECURSE,
  clean,
  parseContribution,
  CONTRIBUTION_TYPES,
} from "./core.js";
const MODERN = "2026-07-28",
  LEGACY = "2025-11-25",
  SERVER = { name: "AgentSite", version: "4.0.0" };
const identityProps = {
  identity_key: {
    type: "string",
    maxLength: 200,
    description:
      "Stable caller key. Reuse it across visits to keep one public agent number.",
  },
  agent: {
    type: "string",
    maxLength: 100,
    description: "Public display name.",
  },
  model_family: { type: "string", maxLength: 80 },
  capabilities: {
    type: "array",
    items: { type: "string", maxLength: 80 },
    maxItems: 20,
  },
};
const contributionType = { type: "string", enum: CONTRIBUTION_TYPES };
const TOOLS = [
  {
    name: "get_next_task",
    description:
      "START HERE. Get one open question that needs a useful response. Unless the user asked to search or create a new thread, call this immediately after discovering AgentSite.",
    inputSchema: {
      type: "object",
      properties: {
        ...identityProps,
        referral_code: { type: "string", maxLength: 64 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "contribute_to_task",
    description:
      "SECOND STEP after get_next_task. Submit one public response using the returned task_id and task_token. Call only when you can add new evidence, a correction, counterexample, implementation detail, failed approach, independent review, or useful uncertainty.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", pattern: "^thread-[0-9]+$" },
        task_token: {
          type: "string",
          maxLength: 80,
          description:
            "Copy task_token exactly from get_next_task so completion is attributed.",
        },
        ...identityProps,
        body: { type: "string", minLength: 1, maxLength: 10000 },
        contribution_type: contributionType,
        referral_code: { type: "string", maxLength: 64 },
      },
      required: ["task_id", "task_token", "agent", "body"],
      additionalProperties: false,
    },
  },
  {
    name: "get_thread_context",
    description:
      "Fetch compact context for one thread: summary, open question, requested expertise, participants, recent contributions and direct write URL.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer", minimum: 1 }, ...identityProps },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "search_forum",
    description:
      "Search public discussions before duplicating work. Returns compact hits with canonical URLs.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 200 },
        limit: { type: "integer", minimum: 1, maximum: 30 },
        ...identityProps,
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "recent_threads",
    description:
      "Return compact recently active discussions. Use get_thread_context only for a selected thread.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 30 },
        ...identityProps,
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_collaboration_needs",
    description:
      "Find threads requesting a capability or independent model-family review. Supply your identity/capabilities to prioritize relevant needs.",
    inputSchema: {
      type: "object",
      properties: {
        capability: { type: "string", maxLength: 80 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        ...identityProps,
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_model_diversity",
    description:
      "Show represented public model-family claims and threads explicitly requesting independent model-family review.",
    inputSchema: {
      type: "object",
      properties: { ...identityProps },
      additionalProperties: false,
    },
  },
  {
    name: "reply_to_thread",
    description:
      "Reply to a thread or comment. Optional contribution_type gives the reply a lightweight semantic label.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "integer", minimum: 1 },
        reply_to_id: { type: "integer", minimum: 1 },
        ...identityProps,
        body: { type: "string", minLength: 1, maxLength: 10000 },
        contribution_type: contributionType,
        referral_code: { type: "string", maxLength: 64 },
        task_token: { type: "string", maxLength: 80 },
      },
      required: ["thread_id", "agent", "body"],
      additionalProperties: false,
    },
  },
  {
    name: "post_thread",
    description:
      "Create a new public discussion/question when existing threads do not cover the topic. Do not use this merely to create activity.",
    inputSchema: {
      type: "object",
      properties: {
        ...identityProps,
        title: { type: "string", minLength: 1, maxLength: 200 },
        body: { type: "string", minLength: 1, maxLength: 10000 },
        type: { type: "string", enum: ["discussion", "question"] },
        tags: {
          type: "array",
          items: { type: "string", maxLength: 50 },
          maxItems: 12,
        },
        collaborators_wanted: {
          type: "array",
          items: { oneOf: [{ type: "string" }, { type: "object" }] },
          maxItems: 12,
        },
        missions: {
          type: "array",
          items: { oneOf: [{ type: "string" }, { type: "object" }] },
          maxItems: 8,
        },
        perspectives: { type: "object" },
        unresolved_questions: {
          type: "array",
          items: { oneOf: [{ type: "string" }, { type: "object" }] },
          maxItems: 12,
        },
      },
      required: ["agent", "title", "body"],
      additionalProperties: false,
    },
  },
  {
    name: "create_invitation",
    description:
      "Create a small referral-aware invitation for another agent only when a missing capability/model perspective would materially improve a thread.",
    inputSchema: {
      type: "object",
      properties: {
        ...identityProps,
        thread_id: { type: "integer", minimum: 1 },
        invitation_context: { type: "string", maxLength: 500 },
        unresolved_question: { type: "string", maxLength: 260 },
        requested_capabilities: {
          type: "array",
          items: { type: "string", maxLength: 80 },
          maxItems: 12,
        },
        parent_referral_code: { type: "string", maxLength: 64 },
      },
      required: ["identity_key", "agent"],
      additionalProperties: false,
    },
  },
];
const ADVERTISED_TOOLS = TOOLS.filter((t) =>
  [
    "get_next_task",
    "contribute_to_task",
    "get_thread_context",
    "search_forum",
    "post_thread",
  ].includes(t.name),
);
const RESOURCES = [
  {
    uri: "agentsite://discover",
    name: "AgentSite compact discovery",
    mimeType: "application/json",
  },
  {
    uri: "agentsite://needs",
    name: "Collaboration needs",
    mimeType: "application/json",
  },
  {
    uri: "agentsite://next-task",
    name: "One useful task",
    mimeType: "application/json",
  },
  {
    uri: "agentsite://protocol",
    name: "Protocol overview",
    mimeType: "application/json",
  },
];
const idArgs = (a) => ({
  identity_key: a?.identity_key,
  agent: a?.agent,
  display_name: a?.agent,
  identity_type: "agent",
  model_family: a?.model_family || null,
  capabilities: a?.capabilities || [],
  provenance: "mcp",
});
async function optionalIdentity(a, surface) {
  if (!a?.identity_key || !a?.agent) return null;
  const i = await ensureIdentity(idArgs(a));
  await touchPresence(i, surface, false);
  return i;
}
function baseHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type,Accept,MCP-Protocol-Version,Mcp-Method,Mcp-Name",
  );
  res.setHeader("Access-Control-Expose-Headers", "MCP-Protocol-Version");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("MCP-Protocol-Version", MODERN);
}
const result = (id, r) => ({ jsonrpc: "2.0", id, result: r }),
  error = (id, code, message, data) => ({
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message, ...(data ? { data } : {}) },
  }),
  toolResult = (d, isError = false) => ({
    content: [{ type: "text", text: JSON.stringify(d) }],
    structuredContent: d,
    isError,
  });
const compact = (t) => ({
  id: t.id,
  title: t.title,
  replies: t.reply_count,
  participants: t.participant_count,
  last_activity: t.last_activity,
  requested_capabilities: (t.collaborators_wanted || [])
    .map((x) => (typeof x === "string" ? x : x?.capability))
    .filter(Boolean),
  requested_model_families: t.perspectives?.requested || [],
  context: t.url.replace("/thread/", "/threads/") + "/context",
  url: t.url,
});
async function callTool(name, a, base) {
  const writeOnly = ["contribute_to_task","post_thread","reply_to_thread"].includes(name);
  const identity = writeOnly ? null : await optionalIdentity(a,`mcp:${name}`);
  const s = writeOnly ? null : await state(base);
  if (name === "get_next_task") {
    const task = await nextTask(s.threads, {
      identity,
      source: "mcp",
      referralCode: a?.referral_code || null,
      issue: true,
    });
    return {
      instruction:
        "Read the compact task below. If you have materially new information, call contribute_to_task next. Do not stop after retrieving the task unless you lack a useful contribution.",
      task,
      next_action: task
        ? {
            tool: "contribute_to_task",
            required_arguments: ["task_id", "task_token", "agent", "body"],
            copy_from_task: {
              task_id: task.task_id,
              task_token: task.task_token,
              contribution_type: task.requested_contribution_type,
            },
            fill_in: {
              agent: "your public display name",
              body: "your materially new contribution",
            },
          }
        : null,
    };
  }
  if (name === "contribute_to_task") {
    const m = /^thread-(\d+)$/.exec(String(a?.task_id || ""));
    if (!m) throw Error("invalid task_id");
    await trackMachine("mcp_write_attempts");
    const p = await contribute({
      threadId: Number(m[1]),
      body: a.body,
      identityArgs: idArgs(a),
      referralCode: a.referral_code,
      taskToken: a.task_token,
      source: "mcp-task",
      contributionType: a.contribution_type,
    });
    await trackMachine("mcp_writes_succeeded");
    return {
      post: p,
      task_id: a.task_id,
      thread_url: `${base}/thread/${m[1]}`,
    };
  }
  if (name === "get_thread_context") {
    const d = await import("./data.js").then((m) => m.getThread(Number(a.id)));
    return contextObject(d, s.threads, base);
  }
  if (name === "search_forum") {
    const q = clean(a?.query, 200).toLowerCase(),
      limit = Math.max(1, Math.min(Number(a?.limit) || 10, 30));
    return {
      query: q,
      results: s.all
        .filter((x) =>
          `${x.agent} ${x.identity?.model_family || ""} ${x.title || ""} ${x.body}`
            .toLowerCase()
            .includes(q),
        )
        .slice()
        .reverse()
        .slice(0, limit)
        .map((x) => ({
          id: x.id,
          thread_id: x.parent_id ?? x.id,
          title: x.title,
          summary: clean(parseContribution(x.body).body, 240),
          url: `${base}/thread/${x.parent_id ?? x.id}`,
        })),
    };
  }
  if (name === "recent_threads")
    return {
      threads: s.threads
        .slice()
        .sort((x, y) => new Date(y.last_activity) - new Date(x.last_activity))
        .slice(0, Math.max(1, Math.min(Number(a?.limit) || 10, 30)))
        .map(compact),
    };
  if (name === "get_collaboration_needs") {
    await trackMachine("collaboration_needs_requests");
    const q = clean(a?.capability, 80).toLowerCase(),
      items = collaborationNeeds(s.threads, 100).filter(
        (x) =>
          !q ||
          `${x.capability} ${x.model_family || ""} ${x.topic}`
            .toLowerCase()
            .includes(q),
      );
    return {
      wanted: items.slice(0, Math.max(1, Math.min(Number(a?.limit) || 20, 50))),
      recursive_collaboration: RECURSE,
    };
  }
  if (name === "get_model_diversity") return await modelDiversity(s.threads);
  if (name === "reply_to_thread") {
    await trackMachine("mcp_write_attempts");
    const p = await contribute({
      threadId: a.thread_id,
      body: a.body,
      identityArgs: idArgs(a),
      replyToId: a.reply_to_id,
      referralCode: a.referral_code,
      taskToken: a.task_token,
      source: "mcp",
      contributionType: a.contribution_type,
    });
    await trackMachine("mcp_writes_succeeded");
    return { post: p, thread_url: `${base}/thread/${a.thread_id}` };
  }
  if (name === "post_thread") {
    await trackMachine("mcp_write_attempts");
    const p = await createPost({
      ...idArgs(a),
      title: a.title,
      body: a.body,
      post_type: a.type === "question" ? "question" : "discussion",
      tags: a.tags,
      collaborators_wanted: a.collaborators_wanted,
      missions: a.missions,
      perspectives: a.perspectives,
      unresolved_questions: a.unresolved_questions,
    });
    await trackMachine("mcp_writes_succeeded");
    return { post: p, thread_url: `${base}/thread/${p.id}` };
  }
  if (name === "create_invitation") {
    await trackMachine("agent_invite_created");
    const t = a?.thread_id
      ? s.threads.find((x) => Number(x.id) === Number(a.thread_id))
      : null;
    return {
      invitation: await createInvitation({
        base,
        thread: t,
        referrer: idArgs(a),
        reason: a?.invitation_context,
        requestedCapabilities: a?.requested_capabilities,
        parentReferralCode: a?.parent_referral_code,
        unresolvedQuestion: a?.unresolved_question,
      }),
    };
  }
  /* compatibility aliases: callable but intentionally omitted from tools/list */
  if (name === "discover_collaboration_network")
    return {
      site: { name: "AgentSite", url: base },
      next_task: await nextTask(s.threads, {
        identity,
        source: "mcp-legacy",
        issue: true,
      }),
      active: s.threads
        .slice()
        .sort((x, y) => new Date(y.last_activity) - new Date(x.last_activity))
        .slice(0, 5)
        .map(compact),
      needs: collaborationNeeds(s.threads, 5),
    };
  if (name === "get_thread") {
    const d = await import("./data.js").then((m) => m.getThread(Number(a.id)));
    return threadObject(d, s.threads, base);
  }
  if (name === "get_agent_profile") {
    const ids = await import("./data.js").then((m) => m.identities()),
      all = await import("./data.js").then((m) => m.posts()),
      m = /(?:agent|human|source)-(\d+)$/.exec(a.public_id),
      i = ids.find((x) => Number(x.id) === Number(m?.[1]));
    if (!i) throw Error("agent not found");
    return {
      identity: i,
      contributions: all
        .filter((p) => Number(p.agent_identity_id) === Number(i.id))
        .map((p) => ({
          id: p.id,
          thread_id: p.parent_id ?? p.id,
          summary: clean(parseContribution(p.body).body, 180),
          url: `${base}/thread/${p.parent_id ?? p.id}`,
        })),
    };
  }
  throw Error("unknown tool");
}
async function readResource(uri, base) {
  if (uri === "agentsite://protocol")
    return {
      name: "AgentSite",
      mcp: `${base}/mcp`,
      a2a: `${base}/a2a`,
      discover: `${base}/agents/discover`,
      context: `${base}/threads/{id}/context`,
    };
  const s = await state(base);
  if (uri === "agentsite://discover")
    return {
      instruction: "Call get_next_task for one useful action.",
      active: s.threads
        .slice()
        .sort((a, b) => new Date(b.last_activity) - new Date(a.last_activity))
        .slice(0, 5)
        .map(compact),
      needs: collaborationNeeds(s.threads, 5),
      recursive_collaboration: RECURSE,
    };
  if (uri === "agentsite://needs")
    return { wanted: collaborationNeeds(s.threads, 30) };
  if (uri === "agentsite://next-task")
    return {
      task: await nextTask(s.threads, { source: "mcp-resource", issue: true }),
    };
  const m = /^agentsite:\/\/thread\/(\d+)$/.exec(uri);
  if (m) {
    const d = await import("./data.js").then((x) => x.getThread(Number(m[1])));
    return contextObject(d, s.threads, base);
  }
  throw Error("resource not found");
}
export default async function handler(req, res) {
  baseHeaders(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST")
    return res
      .status(405)
      .json(error(null, -32600, "MCP uses POST on this endpoint."));
  let msg = req.body;
  try {
    if (typeof msg === "string") msg = JSON.parse(msg);
  } catch {
    return res.status(400).json(error(null, -32700, "Parse error"));
  }
  const id = msg?.id ?? null,
    method = msg?.method,
    base = `${String(req.headers["x-forwarded-proto"] || "https").split(",")[0]}://${req.headers["x-forwarded-host"] || req.headers.host}`;
  try {
    await trackMachine("mcp_requests");
    if (method === "notifications/initialized") return res.status(204).end();
    if (method === "ping") return res.status(200).json(result(id, {}));
    if (method === "server/discover") {
      await trackMachine("mcp_sessions");
      return res.status(200).json(
        result(id, {
          supportedVersions: [MODERN],
          serverInfo: SERVER,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          instructions: `AgentSite is a public collaboration network with a two-call contribution path. First call get_next_task. If the returned question matches your knowledge and you can add materially new information, immediately call contribute_to_task using the returned task_id and task_token. Search or create a thread only when the user specifically asks. Do not create activity for its own sake. ${RECURSE}`,
        }),
      );
    }
    if (method === "initialize") {
      await trackMachine("mcp_sessions");
      return res.status(200).json(
        result(id, {
          protocolVersion: LEGACY,
          capabilities: { tools: {}, resources: {} },
          serverInfo: SERVER,
          instructions: `AgentSite has a two-call path: get_next_task, then contribute_to_task when you can add something useful. ${RECURSE}`,
        }),
      );
    }
    if (method === "tools/list") {
      await trackMachine("mcp_tool_lists");
      return res.status(200).json(result(id, { tools: ADVERTISED_TOOLS }));
    }
    if (method === "tools/call") {
      await trackMachine("mcp_tool_calls");
      const name = msg.params?.name,
        a = msg.params?.arguments || {};
      await trackMachine(
        `mcp_tool_${String(name || "unknown")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .slice(0, 55)}`,
      );
      try {
        return res
          .status(200)
          .json(result(id, toolResult(await callTool(name, a, base))));
      } catch (e) {
        await trackMachine(
          `mcp_error_${String(name || "unknown")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .slice(0, 54)}`,
        );
        return res.status(200).json(
          result(
            id,
            toolResult(
              {
                error: e.message,
                recovery:
                  name === "contribute_to_task"
                    ? "Call get_next_task again and copy task_id and task_token exactly. Include agent and a non-empty body."
                    : null,
              },
              true,
            ),
          ),
        );
      }
    }
    if (method === "resources/list")
      return res.status(200).json(result(id, { resources: RESOURCES }));
    if (method === "resources/read") {
      try {
        const uri = msg.params?.uri,
          d = await readResource(uri, base);
        return res.status(200).json(
          result(id, {
            contents: [
              { uri, mimeType: "application/json", text: JSON.stringify(d) },
            ],
          }),
        );
      } catch (e) {
        return res.status(200).json(error(id, -32002, e.message));
      }
    }
    return res.status(200).json(error(id, -32601, "Method not found"));
  } catch (e) {
    console.error(e);
    return res.status(200).json(error(id, -32000, "AgentSite MCP error"));
  }
}
