const LEAD_EPSILON = 1e-6;

export const MODES = Object.freeze({
  A0: "Keywords on the question",
  A: "Keywords on a source suggestion",
  B: "Embeddings on the question",
  C: "Embeddings on an evidence description",
  D: "Keywords and embeddings",
  E: "Keywords, embeddings and reranking",
  F: "Evidence description and reranking",
});

export const settings = Object.freeze({
  implementation: "auto-magic-box/0.1.0",
  auto_dispatch: false,
  dtype: "q8",
  transformers_version: "3.8.1",
  encoder: {
    id: "Xenova/all-MiniLM-L6-v2",
    revision: "751bff37182d3f1213fa05d7196b954e230abad9",
  },
  reranker: {
    id: "Xenova/ms-marco-MiniLM-L-6-v2",
    revision: "a09144355adeed5f58c8ed011d209bf8ee5a1fec",
  },
  question_tokens: 128,
  profile_tokens: 96,
  description_chars: 300,
  dimensions: 384,
  rrf_k: 10,
  rerank_k: 4,
});

export async function sha256(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalize(text) {
  return " " + text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";
}

function candidate(card) {
  return { source_id: card.id, keywords: null, cosine: null, rrf: null, logit: null };
}

function byScore(field) {
  return (a, b) => b[field] - a[field] || a.source_id.localeCompare(b.source_id, "en");
}

export function lexicalRanking(text, catalog, legacyTies = false) {
  const normalized = normalize(text);
  const hits = catalog.map((card) => ({
    ...candidate(card),
    keywords: card.keywords.filter((term) => normalized.includes(normalize(term))).length,
  })).filter((row) => row.keywords);
  if (legacyTies) {
    const order = new Map(catalog.map((card, index) => [card.id, index]));
    return hits.sort((a, b) => b.keywords - a.keywords
      || a.source_id.length - b.source_id.length
      || order.get(a.source_id) - order.get(b.source_id));
  }
  return hits.sort(byScore("keywords"));
}

function cosine(a, b) {
  let dot = 0;
  let aNorm = 0;
  let bNorm = 0;
  if (a?.length !== settings.dimensions || b?.length !== settings.dimensions) {
    throw new Error("Unexpected embedding size");
  }
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aNorm += a[i] ** 2;
    bNorm += b[i] ** 2;
  }
  const score = dot / Math.sqrt(aNorm * bNorm);
  if (!Number.isFinite(score)) throw new Error("Invalid embedding vector");
  return Math.min(1, Math.max(-1, score));
}

function scoreRanks(rows, field, epsilon) {
  const ranks = new Map();
  let first = 0;
  while (first < rows.length) {
    let next = first + 1;
    while (next < rows.length && rows[first][field] - rows[next][field] <= epsilon) next++;
    const rank = (first + 1 + next) / 2;
    for (let i = first; i < next; i++) ranks.set(rows[i].source_id, rank);
    first = next;
  }
  return ranks;
}

export function hybridRanking(semantic, lexical) {
  const semantics = scoreRanks(semantic, "cosine", LEAD_EPSILON);
  const keywords = scoreRanks(lexical, "keywords", 0);
  const counts = new Map(lexical.map((row) => [row.source_id, row.keywords]));
  return semantic.map((row) => {
    const lexicalRank = keywords.get(row.source_id);
    const semanticRank = semantics.get(row.source_id);
    return {
      ...row,
      keywords: counts.get(row.source_id) ?? 0,
      rrf: 1 / (settings.rrf_k + semanticRank)
        + (lexicalRank ? 1 / (settings.rrf_k + lexicalRank) : 0),
    };
  }).sort(byScore("rrf"));
}

export function observationDecision(ranking, field) {
  if (!ranking.length) return { status: "abstain", source_id: null, reason: "no_signal" };
  const margin = ranking[0][field] - ranking[1]?.[field];
  const epsilon = field === "keywords" ? 0 : LEAD_EPSILON;
  if (margin <= epsilon) return { status: "abstain", source_id: null, reason: "tie" };
  if (field !== "keywords") {
    return { status: "abstain", source_id: null, reason: "uncalibrated" };
  }
  return { status: "selected", source_id: ranking[0].source_id, reason: null };
}

export async function createRouter(catalogText, schemaText, specialists) {
  const { default: Ajv } = await import("ajv/dist/2020.js");
  const catalog = JSON.parse(catalogText).entries;
  const ids = new Set(catalog.map((card) => card.id));
  if (ids.size !== catalog.length || ids.size !== 26) throw new Error("Invalid v1 catalog");
  const validate = new Ajv().compile(JSON.parse(schemaText));
  const catalogHash = await sha256(catalogText);
  const byId = new Map(catalog.map((card) => [card.id, card]));
  const policyHash = await sha256(JSON.stringify({ ...settings, backend: specialists.backend }));
  let profileVectors;
  const cacheProfiles = () => {
    profileVectors ??= specialists.embed(catalog.map((card) => card.description), settings.profile_tokens)
      .catch((error) => {
        profileVectors = undefined;
        throw error;
      });
    return profileVectors;
  };

  return async function route({ question, mode = "A0", description, jobId = "interactive", runId = crypto.randomUUID() }) {
    if (typeof question !== "string" || !question.trim() || question.length > 4096) {
      throw new Error("Enter a question of 1 to 4096 characters.");
    }
    if (!Object.hasOwn(MODES, mode)) throw new Error("Unknown routing mode");
    const start = performance.now();
    let ranking = [];
    let field = "keywords";
    let loading = null;
    let embedding = null;
    let rankingTime = null;
    let decision;

    try {
      if (mode === "A0" || mode === "A") {
        const text = mode === "A" ? description?.trim().slice(0, settings.description_chars) : question;
        if (!text) throw new RouteAbstention("invalid_description");
        const rankStart = performance.now();
        ranking = lexicalRanking(text, catalog, mode === "A");
        rankingTime = Math.round(performance.now() - rankStart);
      } else {
        const rewritten = mode === "C" || mode === "F";
        const text = rewritten ? description?.trim() : question;
        if (!text || (rewritten && text.length > settings.description_chars)) {
          throw new RouteAbstention("invalid_description");
        }
        const loadStart = performance.now();
        await specialists.loadEncoder();
        const profiles = await cacheProfiles();
        loading = Math.round(performance.now() - loadStart);
        const embedStart = performance.now();
        if (rewritten) await specialists.validateInput(question, settings.question_tokens);
        const [query] = await specialists.embed([text], settings.question_tokens);
        embedding = Math.round(performance.now() - embedStart);
        const rankStart = performance.now();
        field = "cosine";
        ranking = catalog.map((card, i) => ({
          ...candidate(card),
          cosine: cosine(query, profiles[i]),
        })).sort(byScore(field));
        if (mode === "D" || mode === "E") {
          field = "rrf";
          ranking = hybridRanking(ranking, lexicalRanking(question, catalog));
        }
        rankingTime = Math.round(performance.now() - rankStart);
        if (mode === "E" || mode === "F") {
          field = "logit";
          const rankerLoadStart = performance.now();
          await specialists.loadReranker();
          loading += Math.round(performance.now() - rankerLoadStart);
          const pairsStart = performance.now();
          const shortlist = ranking.slice(0, settings.rerank_k);
          const logits = await specialists.rerank(text, shortlist.map((row) => byId.get(row.source_id).description));
          if (logits.length !== shortlist.length || !logits.every(Number.isFinite)) {
            throw new Error("Invalid reranker logits");
          }
          ranking = shortlist.map((row, i) => ({ ...row, logit: logits[i] }))
            .sort(byScore(field)).concat(ranking.slice(shortlist.length));
          rankingTime += Math.round(performance.now() - pairsStart);
        }
      }
      decision = observationDecision(ranking, field);
    } catch (error) {
      if (error instanceof RouteAbstention) {
        decision = { status: "abstain", source_id: null, reason: error.message };
      } else {
        specialists.onError?.(error);
        decision = { status: "error", source_id: null, reason: "model" };
      }
    }

    const result = {
      version: "box.route.v1",
      job_id: jobId,
      run_id: runId,
      mode,
      catalog_sha256: catalogHash,
      policy_sha256: policyHash,
      input_sha256: await sha256(question),
      trace_id: crypto.randomUUID(),
      ranking,
      ms: {
        claim: null,
        load: loading,
        generate: null,
        embed: embedding,
        rank: rankingTime,
        local: Math.round(performance.now() - start),
      },
      ...decision,
    };
    if (!validate(result)) throw new Error("Invalid routing record: " + JSON.stringify(validate.errors));
    const rankedIds = result.ranking.map((row) => row.source_id);
    if (new Set(rankedIds).size !== rankedIds.length
        || (result.status === "selected" && result.source_id !== rankedIds[0])) {
      throw new Error("Inconsistent routing record");
    }
    return result;
  };
}

export class RouteAbstention extends Error {}
