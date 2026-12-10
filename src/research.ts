import { InvalidQuery, searchSources, sourceGroups, type Source } from './research-sources';

const LOOKUP_LIMIT = 3;
const QUERY_ATTEMPTS = 2;
const recordTypes = [
  { label: 'Forecast for a place and date', ids: ['nws', 'openmeteo'] },
  { label: 'Recorded earthquake with date and magnitude', ids: ['usgs'] },
  { label: 'Official statistic for a place and period', ids: ['worldbank', 'bls', 'eurostat', 'oecd'] },
  { label: 'Wild species observation with date and location', ids: ['gbif', 'inaturalist'] },
  { label: 'Scientific study or research dataset', ids: ['europepmc', 'pubmed', 'arxiv', 'crossref', 'datacite', 'dblp'] },
  { label: 'Book edition, primary text, or archive record', ids: ['openlibrary', 'gutendex', 'loc', 'archive', 'wikisource'] },
  { label: 'Definition, background article, or reference entry', ids: ['wikipedia', 'wiktionary', 'wikibooks', 'wikivoyage', 'commons', 'wikidata'] },
];
// A source ID follows the category and domain, with supported outputs after the colon.
const sourceProfiles: Record<string, string> = {
  wikipedia: 'reference. information. wikipedia: encyclopedia article excerpts',
  wiktionary: 'reference. language. wiktionary: dictionary entry excerpts',
  wikibooks: 'reference. education. wikibooks: textbook and tutorial excerpts',
  wikisource: 'reference. history. wikisource: primary text excerpts',
  wikivoyage: 'reference. travel. wikivoyage: travel guide excerpts',
  commons: 'reference. media. commons: image file records, descriptions',
  wikidata: 'reference. information. wikidata: entity records, short descriptions',
  europepmc: 'technical. biology and medicine. europepmc: biomedical citations, abstracts',
  pubmed: 'technical. biology and medicine. pubmed: biomedical citations, abstracts',
  arxiv: 'technical. physics mathematics and computing. arxiv: preprint metadata, available descriptions',
  crossref: 'technical. scholarly information. crossref: publication citations, available abstracts',
  datacite: 'technical. scholarly information. datacite: dataset and research object metadata, available descriptions',
  dblp: 'technical. computer science. dblp: computer science publication citations',
  openlibrary: 'reference. literature. openlibrary: book catalog records, author and publication metadata',
  gutendex: 'reference. literature. gutendex: public domain book catalog records, available summaries and subjects',
  loc: 'reference. history. loc: historical catalog records, available descriptions',
  archive: 'reference. history. archive: digitized collection catalog records, available descriptions',
  worldbank: 'official statistics. economics. worldbank: country development indicator time series',
  bls: 'official statistics. economics. bls: us jobs wages and prices time series',
  eurostat: 'official statistics. economics. eurostat: european statistical dataset observations',
  oecd: 'official statistics. economics. oecd: international statistical series excerpts',
  usgs: 'raw data. earth science. usgs: dated earthquake event records',
  nws: 'raw data. earth science. nws: us weather forecast periods',
  openmeteo: 'raw data. earth science. openmeteo: current temperature, precipitation, wind speed',
  gbif: 'raw data. biology. gbif: species occurrence records',
  inaturalist: 'raw data. biology. inaturalist: research-grade species observation records',
};

// Band membership is scoring metadata. Only the completions enter the grammar.
const reviewBands = [
  { label: 'relevant', phrases: [
    "directly relevant", "highly relevant", "particularly pertinent",
    "especially useful", "clearly germane", "plainly relevant",
    "central", "crucial", "essential",
    "vital", "integral", "fundamental",
    "indispensable", "key", "valuable",
    "important", "helpful", "useful",
    "pertinent", "germane", "relevant",
    "closely related", "strongly connected", "ideally suited",
    "well suited", "immediately applicable", "uniquely valuable",
    "expressly applicable", "demonstrably relevant", "substantially relevant",
    "materially relevant", "decidedly useful", "exceptionally pertinent",
  ] },
  { label: 'ambivalent', phrases: [
    "possibly relevant", "potentially useful", "partially relevant",
    "somewhat related", "indirectly relevant", "conditionally relevant",
    "occasionally useful", "sometimes relevant", "perhaps pertinent",
    "arguably relevant", "moderately useful", "loosely related",
    "broadly related", "generally related", "tentatively applicable",
    "conceivably useful", "provisionally relevant", "intermittently relevant",
    "unevenly applicable", "variably relevant", "selectively applicable",
    "partly useful", "imperfectly suited", "approximately relevant",
    "contextually relevant", "incidentally useful", "peripherally relevant",
    "tangentially related", "remotely connected", "of uncertain relevance",
    "open to interpretation as relevant", "hard to classify as relevant", "ambiguous in its relation",
    "unclear in its connection",
  ] },
  { label: 'pessimistic', phrases: [
    "irrelevant", "unrelated", "inapplicable",
    "extraneous", "immaterial", "unimportant",
    "unhelpful", "unsuited", "peripheral at best",
    "tangential at best", "poorly suited", "barely relevant",
    "scarcely related", "hardly pertinent", "minimally useful",
    "largely irrelevant", "mostly unrelated", "entirely irrelevant",
    "wholly unrelated", "completely irrelevant", "totally unrelated",
    "utterly irrelevant", "profoundly irrelevant", "exceptionally ill suited",
    "decisively irrelevant", "patently irrelevant", "manifestly unrelated",
    "obviously irrelevant", "demonstrably unrelated", "virtually irrelevant",
    "effectively unrelated", "essentially irrelevant", "unlikely to be relevant",
  ] },
];
const reviewField = reviewBands.flatMap(band => band.phrases);

type ProfileDecision = { offset?: number; candidates: [string, number][] };

// Compare sibling fields at one observed token position. A token compatible
// with several siblings cannot be credited to any one of them.
function profileBranches(sampled: string, choices: string[], decisions: ProfileDecision[], temperature: number) {
  const branches = [];
  for (const step of decisions) {
    if (step.offset === undefined || step.offset > sampled.length) continue;
    const prefix = sampled.slice(0, step.offset);
    const possible = choices.filter(choice => choice.startsWith(prefix));
    if (possible.length < 2) continue;
    const fields = possible.map(choice => choice.split(/\. |: /, 3));
    const level = fields[0].findIndex((field, i) => fields.some(parts => parts[i] !== field));
    if (level < 0) continue;
    const labels = [...new Set(fields.map(parts => parts[level]))];
    const masses = new Map<string, number>();
    for (const [token, logp] of step.candidates) {
      const matching = new Set(possible.flatMap((choice, i) => choice.startsWith(prefix + token) ? [fields[i][level]] : []));
      if (matching.size !== 1) continue;
      const [label] = matching;
      masses.set(label, (masses.get(label) ?? 0) + Math.exp(logp));
    }
    if (!masses.size) continue;
    const resolvedMass = [...masses.values()].reduce((sum, mass) => sum + mass, 0);
    branches.push({ prefix, level, resolvedMass, choices: labels.map(label => {
      const mass = masses.get(label);
      const bestOther = Math.max(0, ...labels.filter(other => other !== label).map(other => masses.get(other) ?? 0));
      return { label, observedMass: mass ?? null,
        observedMargin: mass && bestOther ? temperature * Math.log(mass / bestOther) : null };
    }) });
  }
  return branches;
}

type Event = { label: string; text: string; title?: string; url?: string };
type Generate = (instructions: string, input: string, maxTokens: number, choices?: string[]) => Promise<{ text: string; finishReason: string | null; scores?: string }>;

function clip(text: string, bytes: number): string {
  return new TextDecoder().decode(new TextEncoder().encode(text).slice(0, bytes)).replace(/\uFFFD$/, '');
}

function menuReply(reply: string, options: string[]): number {
  const choices = new Set<number>();
  for (const line of reply.trim().split(/\r?\n/)) {
    const clean = line.trim()
      .replace(/^(?:(?:the )?(?:correct answer|answer|letter|choice|option) is|I (?:would |will |might )?(?:choose|pick|select) (?:the )?(?:letter|option)?|I'll (?:choose|pick|select) (?:the )?(?:letter|option)?)\s*:?\s*/i, '')
      .replace(/^[*_"'`]+|[.!)*_"'`]+$/g, '').trim().toLowerCase();
    const index = options.findIndex((label, i) => {
      const letter = String.fromCharCode(97 + i);
      return clean === letter || clean === label.toLowerCase() ||
        clean.replace(/^([a-z])(?:[.):\s-]+|["']\s*[:.)-]\s*)/, '$1 ') === letter + ' ' + label.toLowerCase();
    });
    if (index >= 0) choices.add(index);
  }
  return choices.size === 1 ? [...choices][0] : -1;
}

// Each option is a literal slice of the source. Selecting it never requires copying a quote.
function passages(source: Source): string[] {
  let body = source.excerpt;
  if (body.startsWith(source.title + '. ')) body = body.slice(source.title.length + 2);
  // Split after sentence boundaries, preserving punctuation and decimal numbers.
  const sentences = body.split(/(?<=[.!?])\s+(?=[A-Z0-9"'“])/u);
  const chunks: string[] = [];
  for (const sentence of sentences) {
    let rest = sentence.trim();
    while (rest && chunks.length < 4) {
      const prefix = clip(rest, 138);
      const end = prefix.length < rest.length && prefix.lastIndexOf(' ') > 0 ? prefix.lastIndexOf(' ') : prefix.length;
      chunks.push(rest.slice(0, end));
      rest = rest.slice(end).trimStart();
    }
    if (chunks.length === 4) break;
  }
  return chunks;
}

export async function research(question: string, generate: Generate, log: (event: Event) => void, checkpoint?: <T>(step: string, run: () => Promise<T>) => Promise<T>) {
  let generationStep = 0;
  const ask: Generate = (instructions, input, maxTokens) => {
    const step = JSON.stringify(['model', generationStep++, instructions, input, maxTokens]);
    const run = () => generate(instructions, input, maxTokens);
    return checkpoint ? checkpoint(step, run) : run();
  };
  const evidenceInput = () => `Retrieved passages:\n${notes.join('\n')}\n\nQuestion: ${subject}`;
  const subject = clip(question, 180);
  const notes: string[] = [];
  const trace: string[] = [];
  const read = new Set<string>();
  let feedback = '';
  let supported = false;

  function record(label: string, text: string) {
    trace.push(`${label}: ${text}`);
    log({ label, text });
  }

  async function choose(stage: string, instruction: string, input: string, options: string[]): Promise<number> {
    const menu = options.map((option, i) => `${String.fromCharCode(65 + i)}. ${option}`).join('\n');
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = instruction + (attempt ? ' Choose exactly one letter from this menu.' : ' Reply with one letter.');
      const { text: reply } = await ask(prompt, `${input}\n${menu}`, 16);
      const index = menuReply(reply, options);
      record(stage, index < 0 ? `Unrecognized: ${reply}` : `${reply.trim()} → ${options[index]}`);
      if (index >= 0) return index;
    }
    feedback = `Could not select one option for ${stage}.`;
    return -1;
  }

  const tools = sourceGroups.flatMap(group => group.tools);
  let shortlist: { tool: (typeof tools)[number]; reason: string }[] = [];
  let shortlistNeed = '';
  const triedSources = new Set<string>();
  let eligible = tools;
  let expected = '';
  let need = (await ask('The app will search for you. Name the fact it should look up in one short phrase.', subject, 36)).text.trim();
  record('Research target', need);
  for (let round = 1; round <= LOOKUP_LIMIT; round++) {
    const targetContext = `Question: ${subject}\nWanted: ${clip(need, 100)}\nLast attempt: ${clip(feedback, 115) || 'none'}`;
    const remainingTools = tools.filter(tool => !triedSources.has(tool.id));
    eligible = eligible.filter(tool => !triedSources.has(tool.id));
    if (shortlistNeed !== need || round === 1 || !eligible.length) {
      shortlistNeed = need;
      shortlist = [];
      const availableTypes = recordTypes.filter(type => remainingTools.some(tool => type.ids.includes(tool.id)));
      const typeIndex = await choose('Record type', 'What kind of record would directly answer the question?', targetContext, availableTypes.map(type => type.label));
      const type = availableTypes[typeIndex];
      if (!type) {
        shortlistNeed = '';
        continue;
      }
      eligible = remainingTools.filter(tool => type.ids.includes(tool.id));
      const { text: criterion } = await ask(
        'In one short sentence, say which fields or facts a useful record must contain. Describe the evidence to look for.',
        `${targetContext}\nRecord type: ${type.label}`, 40,
      );
      expected = clip(criterion.trim(), 115);
      record('Expected evidence', expected);
    }
    const context = `${targetContext}\nExpected evidence: ${expected}`;
    if (!shortlist.length && eligible.length > 3) {
      const menu = eligible.map(tool => `${tool.id}: ${tool.label}`).join('\n');
      let reconsidered = false;
      for (let attempt = 0; attempt < 2 && shortlist.length < 3; attempt++) {
        const remaining = 3 - shortlist.length;
        const { text: proposal } = await ask(
          `Recommend ${remaining} distinct tools that could supply the wanted fact. For each, write TOOL_ID: the specific evidence it could return. Use one line per tool.`,
          `Available tools:\n${menu}\n${context}\nAlready shortlisted: ${shortlist.map(candidate => candidate.tool.id).join(', ') || 'none'}`, 100,
        );
        let alternative: (typeof tools)[number] | undefined;
        for (const line of proposal.split('\n')) {
          const entry = line.trim().replace(/^(?:[-*]\s+|\d+[.)]\s*)/, '')
            .replace(/^TOOL_ID\s*:\s*/i, '');
          const colon = entry.indexOf(':');
          if (colon < 0) continue;
          const name = entry.slice(0, colon).replace(/[*`]/g, '').trim().toLowerCase();
          const reason = entry.slice(colon + 1).replace(/^\s*TOOL_ID\s*:\s*/i, '').trim();
          const tool = remainingTools.find(option => option.id === name || option.label.toLowerCase() === name)
            ?? (['national weather service', 'national weather service (nws)'].includes(name)
              ? remainingTools.find(option => option.id === 'nws') : undefined);
          if (!tool || !reason) continue;
          if (!eligible.includes(tool)) {
            alternative ??= tool;
            continue;
          }
          if (shortlist.length < 3 && !shortlist.some(candidate => candidate.tool === tool)) {
            shortlist.push({ tool, reason: clip(reason, 100) });
          }
        }
        record('Source proposals', proposal);
        if (alternative && !reconsidered) {
          reconsidered = true;
          const currentType = recordTypes.find(type => type.ids.includes(eligible[0].id))!;
          const alternativeType = recordTypes.find(type => type.ids.includes(alternative.id))!;
          const choice = await choose('Record type reconsidered', 'Which record type better matches the original question?',
            `Question: ${subject}\nOutside recommendation: ${alternative.label}`, [currentType.label, alternativeType.label]);
          if (choice === 1) {
            eligible = remainingTools.filter(tool => alternativeType.ids.includes(tool.id));
            shortlist = [];
            break;
          }
        }
      }
    }
    let tool: (typeof tools)[number];
    if (shortlist.length) {
      const choice = shortlist.length === 1 ? 0 : await choose(
        'Source choice', 'Compare what each source could return. Which is most likely to provide the exact evidence wanted?',
        context, shortlist.map(candidate => `${candidate.tool.label}: ${candidate.reason}`),
      );
      const [candidate] = shortlist.splice(Math.max(0, choice), 1);
      tool = candidate.tool;
      record('Source selected', tool.label);
    } else {
      const toolIndex = eligible.length === 1 ? 0 : await choose('Tool', 'Which source can best provide the expected evidence?', context, eligible.map(tool => tool.label));
      if (toolIndex < 0) continue;
      tool = eligible[toolIndex];
    }
    triedSources.add(tool.id);
    let query = '';
    let queryError = '';
    let available: Source[] = [];
    const attemptedQueries = new Set<string>();
    for (let attempt = 0; attempt < QUERY_ATTEMPTS; attempt++) {
      const retry = queryError ? `\nRejected query: ${clip(query, 160)}\nProblem: ${queryError}\nWrite a different query for the same source.` : '';
      const { text: raw } = await ask(`The app will send your query to ${tool.label}. ${tool.hint} Output just the input.`, context + retry, 42);
      const line = raw.match(/^\s*(?:[-*]\s*)?QUERY\s*:\s*(.+)$/im)?.[1] ?? raw.trim();
      query = line.replace(/^(?:search (?:input|query|terms)|query)\s*:\s*/i, '').replace(/^["“](.*)["”]$/, '$1').trim();
      record('Query proposed', raw);
      const key = JSON.stringify(['lookup', tool.id, query]);
      try {
        if (!query || /[\r\n]/.test(query) || query.length > 160) {
          throw new InvalidQuery('Query must be one short line.');
        }
        if (attemptedQueries.has(query.toLowerCase())) {
          throw new InvalidQuery('The retry repeated the rejected query.');
        }
        attemptedQueries.add(query.toLowerCase());
        record('Searching', tool.id + ': ' + query);
        const run = async () => {
          try {
            return { hits: await searchSources(tool, query, read), error: '', invalid: false };
          } catch (error) {
            return { hits: [], error: error instanceof Error ? error.message : String(error), invalid: error instanceof InvalidQuery };
          }
        };
        const result = checkpoint ? await checkpoint(key, run) : await run();
        if (result.invalid) throw new InvalidQuery(result.error);
        if (result.error) throw new Error(result.error);
        available = result.hits.filter(hit => !read.has(hit.url));
        if (!available.length) {
          feedback = `No new results from ${tool.label}. Try a different source.`;
          record('Lookup skipped', feedback);
        }
        break;
      } catch (error) {
        if (error instanceof InvalidQuery) {
          queryError = error.message;
          feedback = `${tool.label}: ${queryError}`;
          record('Invalid query', feedback);
          continue;
        }
        feedback = `${tool.label}: ${error instanceof Error ? error.message : String(error)}`;
        record('Lookup failed', feedback);
        break;
      }
    }
    if (!available.length) continue;
    const titles = available.map(hit => clip(hit.title, 70));
    const pick = available.length === 1 ? 0 : await choose('Search result', 'Which title is most likely to contain the wanted fact?', `Question: ${subject}\nWanted: ${clip(need, 100)}`, [...titles, 'None look useful']);
    if (pick < 0) continue;
    if (pick === available.length) {
      feedback = `No promising title for ${query}. Try a different source.`;
      record('Results skipped', feedback);
      continue;
    }
    const page = available[pick];
    read.add(page.url);
    record('Reading', page.title);
    const options = passages(page);
    const evidence = await choose('Evidence', 'Which passage supplies evidence for the question?', subject, [...options, 'No relevant passage']);
    let passage = options[evidence];
    if (evidence === options.length && options.length) {
      const check = async (text: string, depth: number): Promise<string | undefined> => {
        if (depth === 0) return;
        const middle = text.indexOf(' ', Math.floor(text.length / 2));
        if (middle < 24 || text.length - middle < 24) return;
        const halves = [text.slice(0, middle), text.slice(middle + 1)];
        const pick = await choose('Evidence retry', 'Which half contains a fact that helps answer the question?', subject, [...halves, 'Neither half']);
        if (pick === 0 || pick === 1) return halves[pick];
        if (pick !== halves.length) return;
        return await check(halves[0], depth - 1) ?? await check(halves[1], depth - 1);
      };
      const excerpt = options.join(' ');
      const recovered = await check(excerpt, 2);
      if (recovered) {
        record('Recovered evidence', recovered);
        // Keep the original passage around the matching text for the final answer.
        passage = options.find(option => option.includes(recovered) || recovered.includes(option)) ?? recovered;
      }
    }
    if (!passage) {
      feedback = `${page.title} yielded no usable passage for ${query}.`;
      record('Source skipped', feedback);
      continue;
    }
    notes.push(`[${notes.length + 1}] ${passage}`);
    log({ label: `Source [${notes.length}]`, title: page.title, url: page.url, text: passage });
    const verdict = await ask('Read the retrieved passages. Reply DONE if they answer the whole question. Otherwise name the missing fact.', evidenceInput(), 40);
    const review = verdict.text.trim();
    record('Evidence review', review);
    if (verdict.finishReason === 'stop' && /^done[.!]?$/i.test(review)) {
      supported = true;
      break;
    }
    need = review || need;
    feedback = `Read ${page.title} via ${query}.`;
  }

  const answer = notes.length ? await ask('Read the supplied text. Answer in one sentence using its exact facts and cite the passage number. If a fact is missing, say which one.', `${evidenceInput()}\nAnswer from the passages:`, 160) : null;
  if (answer?.finishReason === 'length') record('Answer limit', 'partial_output_retained');
  const text = answer?.text.trim() || (answer ? 'The model returned no answer.' : 'No supporting passage was found for this question.');
  log({ label: notes.length ? 'Answer and gaps' : 'Result', text: [text, 'Research log', ...trace].join('\n') });
  if (!answer) return 'no_evidence';
  if (!answer.text.trim() || (answer.finishReason !== 'stop' && answer.finishReason !== 'length')) return 'incomplete';
  return supported ? answer.finishReason : 'evidence_unconfirmed';
}

export async function constrainedResearch(question: string, generate: Generate, log: (event: Event) => void, checkpoint?: <T>(step: string, run: () => Promise<T>) => Promise<T>) {
  const trace: string[] = [];
  const subject = clip(question, 360);
  function record(label: string, text: string) {
    trace.push(`${label}: ${text}`);
    log({ label, text });
  }
  function cached<T>(key: unknown[], run: () => Promise<T>) {
    return checkpoint ? checkpoint(JSON.stringify(['constrained-v9', ...key]), run) : run();
  }
  async function ask(stage: string, prompt: string, input: string, choices?: string[], onBranches?: (branches: ReturnType<typeof profileBranches>, temperature: number) => void) {
    const maxTokens = stage === 'Source selection' || stage === 'Source selection within category' || stage === 'Query plan' ? 48 : choices || stage === 'Query' ? 24 : 96;
    const reply = await cached([stage, prompt, input, choices], () =>
      generate(prompt, `Question: ${subject}\n${input}`, maxTokens, choices));
    const value = reply.text.trim();
    const valid = (reply.finishReason === 'stop' || (!choices && reply.finishReason === 'length')) && value && (!choices || choices.includes(value));
    record(stage, valid ? value : 'invalid_output');
    if (valid && reply.finishReason === 'length') record(stage + ' limit', 'partial_output_retained');
    if (choices) {
      const scores = reply.scores ? JSON.parse(reply.scores) : null;
      const branches = stage === 'Source selection' && scores
        ? profileBranches(reply.text, choices, scores.decisions, scores.temperature) : undefined;
      if (branches && scores) onBranches?.(branches, scores.temperature);
      const scoreDetails = stage === 'Source selection' || stage === 'Source selection within category'
        ? { stage, sampled: value, branches, firstDecision: scores?.decisions[0] }
        : { stage, choices, sampled: value, scores };
      record('Choice scores', JSON.stringify(scoreDetails));
    }
    return valid ? value : '';
  }
  const review = (stage: string, criteria: string, input: string) =>
    ask(stage + ' review', criteria, input, ['accept', 'reject']);
  function finish(answer: string, status: string) {
    log({ label: 'Result', text: [answer, 'Research log', ...trace].join('\n') });
    return status;
  }
  const scope = await ask('Question', 'Can this be answered by looking up public evidence?', '', ['lookup', 'clarify', 'unsupported']);
  const questionReview = scope === 'lookup'
    ? await review('Question', 'Is this a specific research question with a clear subject and requested fact?', `Plan: ${scope}`)
    : null;
  if (scope !== 'lookup' || questionReview !== 'accept') {
    record('Question action', 'try_anyway');
  }

  const evidenceNeeded = await ask(
    'Evidence needed',
    'In one short sentence, describe the kind of record or passage that would answer the research question and what it would need to contain. Describe the evidence before choosing a source.',
    '',
  );

  const keywords = (text: string) => text.toLowerCase().match(/[a-z]{3,}/g) ?? [];
  const generic = new Set(['the', 'and', 'for', 'how', 'what', 'which', 'when', 'where', 'does', 'more', 'than', 'much', 'long', 'one']);
  const anchors = keywords(subject).filter(word => !generic.has(word));
  const tools = sourceGroups.flatMap(group => group.tools);
  const remaining = [...tools];
  const seen = new Set<string>();
  let failedSourceReviews = 0;
  let approvedSources = 0;
  for (let sourceAttempt = 0; sourceAttempt < 6 && approvedSources < 2; sourceAttempt++) {
    const profiles = remaining.map(tool => sourceProfiles[tool.id]);
    const sourcePrompt = '[choice-prompt=explicit] Pick the evidence profile that can directly answer the question. Return the full profile exactly.';
    const sourceContext = [evidenceNeeded && `Evidence needed: ${clip(evidenceNeeded, 400)}`, profiles.join('\n')].filter(Boolean).join('\n');
    let categoryMasses: ReturnType<typeof profileBranches>[number]['choices'] = [];
    const sampled = await ask('Source selection', sourcePrompt, sourceContext, profiles, (branches, temperature) => {
      if (temperature > 0) categoryMasses = branches.find(branch => branch.level === 0 && branch.prefix === '')?.choices ?? [];
    });
    let selected = sampled;
    if (sampled && categoryMasses.filter(choice => choice.observedMass).length > 1) {
      const sampledCategory = sampled.split('. ', 1)[0];
      const totalMass = categoryMasses.reduce((sum, choice) => sum + (choice.observedMass ?? 0), 0);
      const weights = categoryMasses.map(({ label, observedMass }) => {
        const mass = observedMass ?? 0;
        const multiplier = label === 'reference' ? 5 : label === 'raw data' ? 0.5 : 1;
        return { label, original: mass / totalMass, weight: mass * multiplier };
      });
      const totalWeight = weights.reduce((sum, choice) => sum + choice.weight, 0);
      const probabilities = weights.map(({ label, original, weight }) => ({
        label, original, adjusted: weight / totalWeight,
      }));
      const category = await cached(['source-category-odds-v2', sourceContext, sampled, probabilities], async () => {
        const current = probabilities.find(choice => choice.label === sampledCategory);
        // Keep the original draw unless its category loses probability.
        if (!current || current.original === 0 || Math.random() * current.original <= current.adjusted) {
          return sampledCategory;
        }
        const gains = probabilities.map(({ label, original, adjusted }) => ({
          label, mass: Math.max(0, adjusted - original),
        }));
        let draw = Math.random() * gains.reduce((sum, choice) => sum + choice.mass, 0);
        return gains.find(choice => (draw -= choice.mass) < 0)?.label ?? sampledCategory;
      });
      record('Source category odds', JSON.stringify({ sampled: sampledCategory, selected: category,
        probabilities: probabilities.map(({ label, adjusted }) => [label, adjusted]) }));
      if (!sampled.startsWith(category + '. ')) {
        const eligible = profiles.filter(profile => profile.startsWith(category + '. '));
        selected = await ask('Source selection within category', sourcePrompt, sourceContext, eligible) || sampled;
      }
    }
    const tool = remaining.find(candidate => sourceProfiles[candidate.id] === selected);
    if (!tool) break;
    record('Source adapter', tool.id);
    remaining.splice(remaining.indexOf(tool), 1);
    if (failedSourceReviews === 5) {
      record('Source selection review', 'auto.accept after five failed reviews');
    } else {
      const sourceOutputs = selected.slice(selected.indexOf(': ') + 2);
      const instruction = '[choice-prompt=explicit] Fill the blank with the phrase that completes the sentence accurately. Return only the missing phrase.';
      const context = `${tool.label} (which provides ${sourceOutputs}) contains information that is ____ to answering this question: "${subject}"`;
      const reply = await cached(['source-review-completion-v2', context, reviewField], () =>
        generate(instruction, context, 32, reviewField));
      const sampled = reply.text.trim();
      const scores = reply.scores ? JSON.parse(reply.scores) : null;
      const first: ProfileDecision | undefined = scores?.decisions.find((step: ProfileDecision) => step.offset === 0);
      const masses = reviewBands.map(() => 0);
      // A reported opening can support several phrases. Count it once if its band is unambiguous.
      for (const [token, logp] of first?.candidates ?? []) {
        if (!token || !Number.isFinite(logp)) continue;
        const matches = reviewBands.map(band => band.phrases.some(phrase => phrase.startsWith(token)));
        const index = matches.indexOf(true);
        if (index >= 0 && matches.lastIndexOf(true) === index) masses[index] += Math.exp(logp);
      }
      const total = masses.reduce((sum, mass) => sum + mass, 0);
      const distribution = total > 0 ? masses.map(mass => mass / total) : null;
      const signedScore = distribution ? distribution[0] - distribution[2] : null;
      const accepted = reply.finishReason === 'stop' && reviewField.includes(sampled) && signedScore !== null && signedScore > 0;
      record('Source selection review', accepted ? 'accept' : 'reject');
      record('Source review distribution', JSON.stringify({ field: 'completion-v2', sampled, firstDecision: first, labels: reviewBands.map(band => band.label),
        observedMass: masses, resolvedMass: total, distribution, signedScore, accepted }));
      if (!accepted) {
        failedSourceReviews++;
        continue;
      }
    }
    approvedSources++;

    const queryPlan = await ask(
      'Query plan',
      'Write one short search note. Identify the subject and the terms this source would use for the requested fact. Follow its input format. Leave the answer for retrieval.',
      [`Source: ${tool.label}. ${tool.hint}`, evidenceNeeded && `Evidence needed: ${clip(evidenceNeeded, 240)}`].filter(Boolean).join('\n'),
    );
    const tried = new Set<string>();
    for (let queryAttempt = 0; queryAttempt < 2; queryAttempt++) {
      const query = await ask('Query', `Write only the lookup query, on one line, in at most 12 words. Preserve the subject and the fact requested. Omit introductions, quotes, and explanations. ${tool.hint}`, [`Source: ${tool.label}`, queryPlan && `Search note: ${clip(queryPlan, 240)}`, tried.size && `Previous queries: ${[...tried].join(' / ')}`].filter(Boolean).join('\n'));
      if (!query || query.length > 240 || /[\r\n]/.test(query) || tried.has(query.toLowerCase())) {
        record('Query validation', 'invalid_or_duplicate');
        continue;
      }
      tried.add(query.toLowerCase());
      if (anchors.length && !keywords(query).some(word => anchors.includes(word))) {
        record('Query validation', 'missing_question_terms');
        continue;
      }
      if (await review('Query', 'Does this query identify the subject and seek the exact fact asked for, in the format accepted by this source?', `Source: ${tool.label}. ${tool.hint}\nQuery: ${query}`) !== 'accept') continue;
      const hits = await cached(['search', tool.id, query, [...seen]], async () => {
        try { return { pages: await searchSources(tool, query, seen), status: 'searched' }; }
        catch (error) { return { pages: [] as Source[], status: error instanceof InvalidQuery ? 'invalid_query' : 'fetch_failed' }; }
      });
      record('Retrieval', hits.pages.length ? `${hits.pages.length} results` : hits.status === 'searched' ? 'no_results' : hits.status);
      const sample = hits.pages.slice(0, 3).map((page, index) => ({ page, id: `result_${index + 1}` }));
      while (sample.length) {
        const id = await ask('Result selection', 'Pick a result likely to answer the exact question.', sample.map(({ id, page }) => `${id}: ${clip(page.title, 160)}`).join('\n'), sample.map(result => result.id));
        const picked = sample.find(result => result.id === id);
        if (!picked) break;
        sample.splice(sample.indexOf(picked), 1);
        const page = picked.page;
        seen.add(page.url);
        const context = `Title: ${clip(page.title, 160)}\nExcerpt: ${clip(page.excerpt, 800)}`;
        if (await review('Result', 'Does this excerpt discuss the exact subject and requested fact?', context) !== 'accept') continue;
        const verdict = await ask('Evidence', 'Classify only what the excerpt states. Direct means it provides the requested answer.', context, ['direct', 'partial', 'irrelevant', 'conflict']);
        if (verdict !== 'direct' || await review('Evidence', 'Does the excerpt explicitly support a complete answer including the requested units and scope?', context) !== 'accept') continue;
        if (await review('Publisher', 'Is this publisher suitable for this specific claim? Reject if the publisher is unclear or unsuitable.', `URL: ${page.url}\n${context}`) !== 'accept') continue;
        const answer = await ask('Answer', 'Answer in one short sentence based only on the excerpt.', context);
        if (!answer || await review('Answer', 'Does every factual part of the proposed answer follow from the excerpt and answer the question?', `${context}\nProposed answer: ${clip(answer, 360)}`) !== 'accept') continue;
        log({ label: 'Accepted evidence', title: page.title, url: page.url, text: page.excerpt });
        record('Accepted evidence', `${page.title} · ${page.url}\n${clip(page.excerpt, 800)}`);
        return finish(answer + ' [1]', 'stop');
      }
    }
  }
  return finish('No complete answer passed evidence review.', 'evidence_unconfirmed');
}
