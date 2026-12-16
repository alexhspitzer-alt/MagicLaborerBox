import Ajv from "ajv/dist/2020.js";
import schema from "../docs/Local_Box_Result_v1.schema.json" with { type: "json" };
import { sha256 } from "./routing.mjs";

const validator = new Ajv();
validator.addFormat("date-time", value => Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value);
export const valid = validator.compile(schema);

export function parseRequest(question) {
  const text = question.trim().replace(/[?!.]$/, "").trim();
  const title = text.match(/^(?:find|give me|what is|what's) (?:the )?doi (?:of|for) (?:the )?(?:(?:paper|article|dataset) (?:titled |called )?)?["“]?([^"”]{1,240})["”]?$/i);
  if (title && title[1].trim()) return { kind: "doi", title: title[1].trim() };

  const quake = text.match(/^(?:(?:what was|where was|find|show me) )?(?:the )?(?:strongest|largest|most powerful) (?:earthquake|quake) (?:worldwide|globally|in the world) (?:on )?(.+) (?:in )?UTC$/i);
  if (!quake) return null;
  let day = quake[1];
  const written = day.match(/^([a-z]+) (\d{1,2}),? (\d{4})$/i);
  if (written) {
    const months = "january february march april may june july august september october november december".split(" ");
    const month = months.indexOf(written[1].toLowerCase()) + 1;
    day = written[3] + "-" + String(month).padStart(2, "0") + "-" + written[2].padStart(2, "0");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))) return null;
  if (new Date(day).toISOString().slice(0, 10) !== day) return null;
  return { kind: "quake", day };
}

function endpoint(source, task) {
  if (task.kind === "quake") {
    if (source !== "usgs") return;
    return "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=" +
      task.day + "T00:00:00.000Z&endtime=" + task.day +
      "T23:59:59.999Z&orderby=magnitude&limit=2&eventtype=earthquake";
  }
  const term = encodeURIComponent(task.title);
  if (source === "crossref") return "https://api.crossref.org/works?rows=5&query.title=" + term;
  if (source === "datacite") return "https://api.datacite.org/dois?page[size]=5&query=" + term;
  if (source === "europepmc") return "https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&pageSize=5&query=TITLE:%22" + term + "%22";
}

function quakeRecord(body, task) {
  const events = body.features;
  if (body.type !== "FeatureCollection" || body.metadata?.status !== 200 ||
      !Array.isArray(events) || !events.length || events.length > 2) return;
  const start = Date.parse(task.day);
  if (events.some(({ properties: p }) => p?.type !== "earthquake" || !Number.isFinite(p.mag) ||
    !Number.isInteger(p.time) || p.time < start || p.time >= start + 86400000)) return;
  const { id, properties: first } = events[0];
  if (!id || !first.place?.trim()) return;
  if (events.length === 2 && first.mag <= events[1].properties.mag) return { conflict: true };
  const time = new Date(first.time).toISOString();
  return {
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/" + encodeURIComponent(id),
    answer: "Magnitude " + first.mag + " · " + first.place + " · " + time.replace("T", " ").replace("Z", " UTC"),
    data: { kind: "earthquake", event_id: id, time_utc: time, magnitude: first.mag,
      location: first.place, evidence_id: "e1" },
    snapshot: events.map(({ id, properties: p }) => ({ id, magnitude: p.mag, time: p.time, place: p.place })),
  };
}

function doiRecord(body, source, task) {
  let pairs;
  if (source === "crossref") pairs = body.message.items.map(item => [item.title?.[0], item.DOI]);
  if (source === "datacite") pairs = body.data.map(item => [item.attributes.titles?.[0]?.title, item.id]);
  if (source === "europepmc") pairs = body.resultList.result.map(item => [item.title, item.doi]);
  const normalize = s => s.normalize("NFC").trim().replace(/\s+/g, " ").replace(/\.$/, "").toLowerCase();
  const matches = pairs.filter(([title, doi]) => typeof title === "string" &&
    normalize(title) === normalize(task.title) && /^10\.\d{4,9}\/\S+$/i.test(doi));
  if (!matches.length) return;
  if (new Set(matches.map(([, doi]) => doi.toLowerCase())).size > 1) return { conflict: true };
  const [title, doi] = matches[0];
  const answer = title + " — DOI " + doi;
  return {
    url: "https://doi.org/" + doi.split("/").map(encodeURIComponent).join("/"),
    answer, snapshot: { title, doi },
    data: { kind: "draft", text: answer, evidence_ids: ["e1"] },
  };
}

export async function research(question, route, fetcher = fetch, report = () => {}) {
  const task = parseRequest(question);
  const result = {
    version: "box.result.v1", job_id: route.run_id, goal_id: route.trace_id,
    contract: !task ? "unresolved" : task.kind === "quake" ? "largest_quake_utc.v1" : "draft.v1",
    status: "review", data: null, evidence: [], reason: task ? "insufficient_evidence" : "unsupported",
  };
  const run = { question, route, result, attempts: [], answer: null, snapshot: null };
  if (route.status === "error") {
    result.status = "error";
    result.reason = "runtime_failed";
  } else if (task && route.input_sha256 === await sha256(question)) {
    for (const { source_id: source } of route.ranking) {
      if (run.attempts.length >= 2) break;
      const query = endpoint(source, task);
      if (!query) continue;
      report("Checking " + source + "…");
      const attempt = { source, query, outcome: "empty" };
      run.attempts.push(attempt);
      try {
        const response = await fetcher(query, { signal: AbortSignal.timeout(15000), credentials: "omit" });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const body = await response.json();
        const record = task.kind === "quake" ? quakeRecord(body, task) : doiRecord(body, source, task);
        if (!record) continue;
        if (record.conflict) {
          attempt.outcome = result.reason = "conflict";
          break;
        }
        const evidence = { id: "e1", source, record: record.url, captured_utc: new Date().toISOString(),
          snapshot_sha256: await sha256(JSON.stringify(record.snapshot)) };
        const candidate = { ...result, status: "ok", reason: null, data: record.data, evidence: [evidence] };
        if (!valid(candidate)) {
          attempt.outcome = "invalid_output";
          continue;
        }
        attempt.outcome = "matched";
        Object.assign(run, { result: candidate, snapshot: record.snapshot, answer: record.answer });
        break;
      } catch (error) {
        attempt.outcome = error.name === "TimeoutError" ? "timeout" : "failed";
      }
    }
    if (run.attempts.length && run.attempts.every(a => ["failed", "timeout"].includes(a.outcome))) {
      Object.assign(result, { status: "error", reason: "tool_failed" });
    }
  }
  if (!valid(run.result)) throw new Error("Invalid research result");
  return run;
}
