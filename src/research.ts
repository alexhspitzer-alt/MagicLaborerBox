import { lookupSource, selectTool, toolMenu, type Source } from './research-sources';
const LOOKUP_LIMIT = 3;

type Event = { label: string; text: string; title?: string; url?: string };
type Generate = (instructions: string, input: string, maxTokens: number) => Promise<string>;

function clip(text: string, bytes: number): string {
  return new TextDecoder().decode(new TextEncoder().encode(text).slice(0, bytes)).replace(/\uFFFD$/, '');
}

export async function research(question: string, generate: Generate, log: (event: Event) => void): Promise<void> {
  const notes: string[] = [];
  const attempts: string[] = [];
  const failures: string[] = [];
  const guesses: string[] = [];

  const seen = new Set<string>();
  for (let round = 0; round < LOOKUP_LIMIT; round++) {
    const evidence = notes.join(' ') || 'None yet.';
    const prior = attempts.join('; ') || 'None.';
    const feedback = failures[failures.length - 1] || '';
    const choice = await generate(
      notes.length
        ? 'Pick the best tool ID for the next evidence lookup. Reply with the ID only, or DONE if the evidence answers the question.'
        : 'No useful evidence yet. Pick one tool ID from the list for the next lookup. Reply with that ID only.',
      `Tools: ${toolMenu}\nQuestion: ${clip(question, 165)}\nEvidence: ${clip(evidence, 120)}\nTried: ${clip(prior, 135)}\nLast problem: ${clip(feedback, 160)}`, 32,
    );
    const guess = `Round ${round + 1}: ${JSON.stringify(choice)}`;
    guesses.push(guess);
    log({ label: 'Raw tool guess', text: guess });
    if (notes.length && /^DONE[.!]?$/i.test(choice.trim())) break;
    const tool = selectTool(choice) ?? selectTool(choice.replace(/^[\s>*_`"']+/, '').replace(/^I (?:would |will )?(?:choose|pick|recommend|use)\s+/i, ''));
    if (!tool) {
      const reason = `Round ${round + 1}: unrecognized tool reply ${JSON.stringify(clip(choice, 150))}`;
      failures.push(reason);
      log({ label: 'Lookup skipped', text: reason });
      continue;
    }
    log({ label: 'Tool selected', text: tool.label });
    const plan = await generate(
      `Write the input to ${tool.id}. ${tool.hint} Output one line containing the query itself. Omit instructions and tool names.`,
      `Question: ${question}\nEvidence: ${clip(evidence, 215)}\nAlready tried: ${clip(prior, 140)}\nLast problem: ${clip(feedback, 160)}`, 80,
    );
    log({ label: 'Plan', text: plan });
    const query = clip((plan.match(/^\s*(?:[-*]\s*)?QUERY\s*:\s*(.+)$/im)?.[1] ?? (plan.trim().includes('\n') ? '' : plan)).trim().replace(/^(?:search (?:input|query|terms)|query)\s*:\s*/i, '').replace(/^["“](.*)["”]$/, '$1').trim(), 150);
    const attempt = `${tool.id}: ${query}`;
    if (!query || attempts.some(previous => previous.replace(/ \(failed\)| \(empty\)$/g, '').toLowerCase() === attempt.toLowerCase())) {
      const reason = query ? 'This tool and query were already tried.' : 'The model did not supply a single query.';
      failures.push(`${tool.label}: ${reason}`);
      log({ label: 'Lookup skipped', text: reason });
      continue;
    }
    attempts.push(attempt);
    log({ label: `Searching ${tool.label}`, text: query });

    let page: Source | undefined;
    try {
      page = await lookupSource(tool, query, seen);
    } catch (error) {
      attempts[attempts.length - 1] += ' (failed)';
      const reason = `${tool.label}: ${error instanceof Error ? error.message : String(error)}`;
      failures.push(reason);
      log({ label: 'Lookup failed', text: reason });
      continue;
    }
    if (!page) {
      attempts[attempts.length - 1] += ' (empty)';
      failures.push(`${tool.label}: no new readable record.`);
      log({ label: 'Source skipped', text: 'No new readable record was returned.' });
      continue;
    }
    const { url } = page;
    seen.add(url + ' ' + page.title);
    const excerpt = clip(page.excerpt, 435);
    const reply = (await generate('Copy one exact passage from the excerpt that helps answer the question. If none helps, reply NO EVIDENCE.', `Question: ${question}\nTitle: ${page.title}\nExcerpt: ${excerpt}`, 100)).trim();
    const quoted = Array.from(reply.matchAll(/["“]([^"”]+)["”]/g), match => match[1].trim());
    const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
    const passage = [reply, ...quoted].find(candidate => candidate && normalize(excerpt).includes(normalize(candidate)));
    if (!passage || /^no evidence\b/i.test(reply)) {
      const reason = `${page.title}: no verified evidence passage. Model replied: ${reply}`;
      failures.push(reason);
      log({ label: 'Source skipped', text: reason });
      continue;
    }
    notes.push(`[${notes.length + 1}] ${passage}`);
    log({ label: `Source [${notes.length}]`, title: page.title, url, text: passage });
  }
  if (!notes.length) {
    log({ label: 'Result', text: ['No supporting passage was found for this question.', ...failures, 'Queries sent', ...attempts, 'Raw tool guesses', ...guesses].join('\n') });
    return;
  }
  const answer = await generate('Answer the original question using only these notes. Use only citation numbers present in the notes. Check that the notes support the specific conclusion requested. For a ranking, counts or an explicit comparison are needed. State what remains unanswered.', `Question: ${question}\nNotes:\n${notes.join('\n')}`, 180);
  log({ label: 'Answer and gaps', text: `${answer}\n\nQueries sent\n${attempts.join('\n')}\n\nRaw tool guesses\n${guesses.join('\n')}` });
}
