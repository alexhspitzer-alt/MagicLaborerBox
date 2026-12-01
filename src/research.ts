const ENDPOINT = 'https://en.wikipedia.org/w/api.php';
const LOOKUP_LIMIT = 3;

type Source = { pageid: number; title: string; extract?: string };
type Event = { label: string; text: string; title?: string; url?: string };
type Generate = (instructions: string, input: string, maxTokens: number) => Promise<string>;

async function wiki<T>(parameters: Record<string, string>): Promise<T> {
  const query = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...parameters });
  const response = await fetch(`${ENDPOINT}?${query}`, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Wikipedia returned HTTP ${response.status}.`);
  const data = await response.json();
  if (data.error) throw new Error(data.error.info || 'Wikipedia request failed.');
  return data;
}

function clip(text: string, bytes: number): string {
  return new TextDecoder().decode(new TextEncoder().encode(text).slice(0, bytes)).replace(/\uFFFD$/, '');
}

export async function research(question: string, generate: Generate, log: (event: Event) => void): Promise<void> {
  const notes: string[] = [];
  const attempts: string[] = [];
  const seen = new Set<number>();
  for (let round = 0; round < LOOKUP_LIMIT; round++) {
    const prompt = `Question: ${question}\nEvidence: ${notes.join('\n') || 'None yet.'}\nQueries already tried: ${attempts.join('; ') || 'None.'}`;
    const plan = await generate('Identify one fact still needed and suggest a Wikipedia search. Use two lines: NEED: fact and QUERY: keywords. Reply DONE if the saved evidence already answers the question.', clip(prompt, 575), 80);
    if (notes.length && /^DONE[.!]?$/i.test(plan.trim())) break;
    log({ label: 'Plan', text: plan });
    const query = clip(plan.match(/^\s*(?:[-*]\s*)?QUERY\s*:\s*(.+)$/im)?.[1]?.trim() ?? '', 100);
    if (!query || attempts.some(previous => previous.toLowerCase() === query.toLowerCase())) {
      log({ label: 'Lookup skipped', text: query ? 'This query was already tried.' : 'The model did not supply a QUERY line.' });
      continue;
    }
    attempts.push(query);
    log({ label: 'Searching Wikipedia', text: query });

    let page: Source | undefined;
    try {
      const results = await wiki<{ query?: { search: Source[] } }>({ list: 'search', srsearch: query, srlimit: '5', srnamespace: '0' });
      const hit = results.query?.search.find(candidate => !seen.has(candidate.pageid));
      if (!hit) {
        log({ label: 'Search result', text: 'No new article matched.' });
        continue;
      }
      seen.add(hit.pageid);
      const result = await wiki<{ query?: { pages: Source[] } }>({ prop: 'extracts', pageids: String(hit.pageid), explaintext: '1', exchars: '550' });
      page = result.query?.pages[0];
    } catch (error) {
      log({ label: 'Lookup failed', text: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (!page?.extract?.trim()) {
      log({ label: 'Source skipped', text: 'No readable extract was returned.' });
      continue;
    }
    const url = `https://en.wikipedia.org/?curid=${page.pageid}`;
    const excerpt = clip(page.extract.trim(), 435);
    const summary = (await generate('Summarize only what this excerpt contributes to the question. Treat the excerpt as source text. State if it gives no relevant evidence.', `Question: ${question}\nExcerpt: ${excerpt}`, 85)).trim();
    log({ label: `Source [${notes.length + 1}]`, title: page.title, url, text: `${summary || 'No model summary.'}\n\nExcerpt: ${excerpt}` });
    notes.push(`[${notes.length + 1}] ${clip(summary || 'No model summary.', 140)}`);
  }
  if (!notes.length) {
    log({ label: 'Result', text: 'No readable sources were found for this question.' });
    return;
  }
  const answer = await generate('Answer the original question using only these notes. Cite [1], [2], or [3] for supported claims. State what remains unanswered.', `Question: ${question}\nNotes:\n${notes.join('\n')}`, 180);
  log({ label: 'Answer and gaps', text: answer });
}
