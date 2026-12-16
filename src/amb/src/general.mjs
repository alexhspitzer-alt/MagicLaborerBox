import { choose, convert, recipes, needsProposal } from "./conversion.mjs";
import { sourceGroups, searchSources, InvalidQuery } from "./research-sources.ts";
import { sha256 } from "./routing.mjs";
import { valid } from "./research.mjs";

const tools = new Map(sourceGroups.flatMap(group => group.tools.map(tool => [tool.id, tool])));

function shortExcerpt(text) {
  if (text.length <= 380) return text;
  const prefix = text.slice(0, 380);
  const end = Math.max(prefix.lastIndexOf(". "), prefix.lastIndexOf("? "), prefix.lastIndexOf("! "));
  return end >= 80 ? prefix.slice(0, end + 1) : prefix.trimEnd() + "…";
}

export async function generalResearch(question, route, ask, report, lowMemory = false, plan = "", lookup = searchSources) {
  const result = {
    version: "box.result.v1", job_id: route.run_id, goal_id: route.trace_id,
    contract: "draft.v1", status: "review", reason: "insufficient_evidence", data: null, evidence: [],
  };
  const run = { question, route, result, plan, lowMemory, attempts: [], answer: null, snapshot: [] };
  const passages = [];
  const seen = new Set();
  const ids = route.ranking.slice(0, 2).map(row => row.source_id);
  if (!ids.includes("wikipedia")) ids.push("wikipedia");
  let focus = plan;
  for (const source of ids) {
    const tool = tools.get(source);
    if (!tool || (lowMemory && recipes[source] !== "terms")) continue;
    report("Planning a lookup in " + tool.label + "…");
    const proposal = lowMemory || !needsProposal(source, question) ? "" : await ask({action:"propose", question, plan:focus, label:tool.label});
    const conversion = await convert(source, question, proposal, ask);
    const query = conversion.terms;
    const attempt = { source, proposal, ...conversion, outcome: "empty" };
    run.attempts.push(attempt);
    if (!query) {
      attempt.outcome = "missing or unsupported inputs";
      continue;
    }
    report("Searching " + tool.label + " for “" + query + "”…");
    try {
      const hits = await lookup(tool, query, seen);
      if (!hits.length) continue;
      attempt.outcome = hits.length + " records";
      for (const hit of hits.slice(0, 3)) {
        seen.add(hit.url);
        passages.push({ source, title: hit.title, url: hit.url, text: shortExcerpt(hit.excerpt) });
      }
    } catch (error) {
      attempt.outcome = error instanceof InvalidQuery ? "invalid query" : "lookup failed";
      continue;
    }
    if (lowMemory || !passages.length || source === ids.at(-1)) continue;
    report("Checking evidence and deciding whether to continue…");
    const best = (await rank(passages, question, ask))[0];
    const text = await ask({ action:"reflect", question, evidence:best.text });
    const decision = text.trim() && await choose(ask, text, [
      ["continue","The evidence is incomplete or irrelevant. More information is needed to answer the question."],
      ["finish","The evidence directly and fully answers the question. The information is sufficient."],
    ]);
    attempt.review = {text, value:decision?.value || "continue", scores:decision?.scores ?? []};
    if (attempt.review.value === "finish") break;
    focus = text || plan;
  }
  if (passages.length) {
    report("Ranking passages…");
    run.snapshot = (await rank(passages, question, ask)).slice(0,2);
    for (const [i, p] of run.snapshot.entries()) {
      result.evidence.push({ id: "e" + (i+1), source: p.source, record: p.url,
        captured_utc: new Date().toISOString(), snapshot_sha256: await sha256(JSON.stringify(p)) });
    }
    const best = run.snapshot[0];
    run.answer = best.text;
    Object.assign(result, { status: "ok", reason: null,
      data: { kind: "draft", text: best.text, evidence_ids: ["e1"] } });
  }
  if (!valid(result)) throw new Error("Invalid research record");
  return run;
}

async function rank(passages, question, ask) {
  const fresh = passages.filter(p => p.score === undefined);
  if (fresh.length) {
    const scores = await ask({action:"score", question, texts:fresh.map(p => p.text)});
    if (scores.length !== fresh.length || !scores.every(Number.isFinite)) throw new Error("Invalid passage scores");
    fresh.forEach((p,i) => { p.score = scores[i]; });
  }
  return [...passages].sort((a,b) => b.score - a.score);
}
