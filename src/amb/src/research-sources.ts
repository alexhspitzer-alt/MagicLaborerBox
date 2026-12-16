export type Source = { title: string; url: string; excerpt: string };
export class InvalidQuery extends Error {}
class HttpError extends Error {
  readonly status: number;
  constructor(status: number) { super(`HTTP ${status}`); this.status = status; }
}
type Tool = { id: string; label: string; hint: string; lookup: (query: string) => Promise<Source[]> };
// The public APIs have unrelated schemas. Each adapter maps only the fields it reads.
type RecordData = Record<string, any>;

async function fetchData(endpoint: string, parameters: Record<string, string> = {}): Promise<Response> {
  const url = new URL(endpoint);
  for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new HttpError(response.status);
  return response;
}

async function json(endpoint: string, parameters?: Record<string, string>): Promise<RecordData> {
  return (await fetchData(endpoint, parameters)).json();
}

function plain(text: unknown): string {
  const template = document.createElement('template');
  template.innerHTML = String(text ?? '');
  return template.content.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

function item(title: unknown, url: unknown, ...parts: unknown[]): Source {
  const heading = plain(title) || 'Untitled record';
  return { title: heading, url: String(url ?? '').replace(/^http:/i, 'https:'), excerpt: [heading, ...parts.map(plain).filter(Boolean)].join('. ') };
}

function safeSource(source: Source): boolean {
  try { return new URL(source.url).protocol === 'https:' && Boolean(source.excerpt.trim()); }
  catch { return false; }
}

function wiki(id: string, label: string, host: string, namespace = '0'): Tool {
  return { id, label, hint: 'Search keywords or a page title.', async lookup(query) {
    const base = `https://${host}`;
    const options = { action: 'query', format: 'json', formatversion: '2', origin: '*' };
    const results = await json(base + '/w/api.php', { ...options, list: 'search', srsearch: query, srnamespace: namespace, srlimit: '5' });
    const hits: RecordData[] = results.query?.search ?? [];
    if (results.error) throw new Error(results.error.info || 'MediaWiki request failed.');
    if (!hits.length) return [];
    const page = await json(base + '/w/api.php', { ...options, pageids: hits.map(hit => hit.pageid).join('|'), prop: 'extracts', exintro: '1', explaintext: '1', exchars: '800', exlimit: '5' });
    const pages: RecordData[] = page.query?.pages ?? [];
    return hits.map(hit => item(hit.title, base + '/?curid=' + hit.pageid, pages.find(record => record.pageid === hit.pageid)?.extract || hit.snippet));
  } };
}

function keywords(id: string, label: string, lookup: Tool['lookup']): Tool {
  return { id, label, hint: 'Use search keywords.', lookup };
}

function fields(query: string, count: number): string[] {
  const parts = query.split('|').map(field => field.trim());
  if (parts.length !== count || parts.some(field => !field)) throw new InvalidQuery('Use the tool’s pipe-separated query format.');
  return parts;
}

function xml(text: string, tag: string): Element[] {
  return Array.from(new DOMParser().parseFromString(text, 'application/xml').getElementsByTagName(tag));
}

function child(node: Element, tag: string): string {
  return node.getElementsByTagName(tag)[0]?.textContent?.trim() ?? '';
}

function recent(rows: RecordData[], format: (row: RecordData) => string): string {
  return rows.slice(0, 5).map(format).join('; ');
}

const tools: Tool[] = [
  wiki('wikipedia', 'Wikipedia overview', 'en.wikipedia.org'),
  wiki('wiktionary', 'Wiktionary words', 'en.wiktionary.org'),
  wiki('wikibooks', 'Wikibooks tutorials', 'en.wikibooks.org'),
  wiki('wikisource', 'Wikisource primary texts', 'en.wikisource.org'),
  wiki('wikivoyage', 'Wikivoyage travel', 'en.wikivoyage.org'),
  wiki('commons', 'Commons images', 'commons.wikimedia.org', '6'),
  keywords('wikidata', 'Wikidata entities', async query => {
    const data = await json('https://www.wikidata.org/w/api.php', { action: 'wbsearchentities', search: query, language: 'en', format: 'json', origin: '*', limit: '5' });
    return (data.search ?? []).map((row: RecordData) => item(row.label, 'https://www.wikidata.org/wiki/' + row.id, row.id, row.description));
  }),
  keywords('europepmc', 'Europe PMC biomedical papers', async query => {
    const data = await json('https://www.ebi.ac.uk/europepmc/webservices/rest/search', { query, resultType: 'core', format: 'json', pageSize: '5' });
    return (data.resultList?.result ?? []).map((row: RecordData) => item(row.title, `https://europepmc.org/article/${encodeURIComponent(row.source)}/${encodeURIComponent(row.id)}`, row.pubYear, row.abstractText));
  }),
  keywords('pubmed', 'PubMed biomedical papers', async query => {
    const base = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
    const data = await json(base + 'esearch.fcgi', { db: 'pubmed', term: query, retmode: 'json', retmax: '5' });
    const ids: string[] = data.esearchresult?.idlist ?? [];
    if (!ids.length) return [];
    const response = await fetchData(base + 'efetch.fcgi', { db: 'pubmed', id: ids.join(','), retmode: 'xml' });
    return xml(await response.text(), 'PubmedArticle').map(node => item(child(node, 'ArticleTitle'), `https://pubmed.ncbi.nlm.nih.gov/${child(node, 'PMID')}/`, child(node, 'Abstract')));
  }),
  keywords('arxiv', 'arXiv preprints', async query => {
    const data = await json('https://api.datacite.org/dois', { query: 'prefix:10.48550 AND (' + query + ')', 'page[size]': '5' });
    return (data.data ?? []).map(({ attributes: row }: RecordData) => item(row.titles?.[0]?.title, 'https://doi.org/' + row.doi, row.publicationYear, row.descriptions?.[0]?.description));
  }),
  keywords('crossref', 'Crossref publication DOIs', async query => {
    const data = await json('https://api.crossref.org/works', { query, rows: '5' });
    return (data.message?.items ?? []).map((row: RecordData) => item(row.title?.[0], 'https://doi.org/' + row.DOI, row['container-title']?.[0], row.abstract));
  }),
  keywords('datacite', 'DataCite dataset DOIs', async query => {
    const data = await json('https://api.datacite.org/dois', { query, 'page[size]': '5' });
    return (data.data ?? []).map(({ attributes: row }: RecordData) => item(row.titles?.[0]?.title, 'https://doi.org/' + row.doi, row.publicationYear, row.descriptions?.[0]?.description));
  }),
  keywords('dblp', 'DBLP computer science', async query => {
    const data = await json('https://dblp.org/search/publ/api', { q: query, format: 'json', h: '5' });
    return (data.result?.hits?.hit ?? []).map(({ info: row }: RecordData) => item(row.title, row.url, row.venue, row.year, row.doi));
  }),
  keywords('openlibrary', 'Open Library books', async query => {
    const data = await json('https://openlibrary.org/search.json', { q: query, limit: '5', fields: 'key,title,author_name,first_publish_year' });
    return (data.docs ?? []).map((row: RecordData) => item(row.title, 'https://openlibrary.org' + row.key, row.author_name?.join(', '), row.first_publish_year));
  }),
  keywords('gutendex', 'Gutendex Gutenberg texts', async query => {
    const data = await json('https://gutendex.com/books/', { search: query });
    return (data.results ?? []).slice(0, 5).map((row: RecordData) => item(row.title, 'https://www.gutenberg.org/ebooks/' + row.id, row.authors?.map((author: RecordData) => author.name).join(', '), row.summaries?.[0] || row.subjects?.slice(0, 3).join(', ')));
  }),
  keywords('loc', 'Library of Congress history', async query => {
    const data = await json('https://www.loc.gov/search/', { q: query, fo: 'json', c: '5' });
    return (data.results ?? []).map((row: RecordData) => item(row.title, row.url || row.id, row.date, Array.isArray(row.description) ? row.description.join(' ') : row.description));
  }),
  keywords('archive', 'Internet Archive collections', async query => {
    const data = await json('https://archive.org/advancedsearch.php', { q: query, rows: '5', output: 'json', fl: 'identifier,title,description,date' });
    return (data.response?.docs ?? []).map((row: RecordData) => item(row.title, 'https://archive.org/details/' + encodeURIComponent(row.identifier), row.date, row.description));
  }),
  { id: 'worldbank', label: 'World Bank country statistics', hint: 'COUNTRY|INDICATOR, e.g. USA|SP.POP.TOTL (population).', async lookup(query) {
    const [country, indicator, year] = fields(query, query.split('|').length === 3 ? 3 : 2);
    const path = `https://api.worldbank.org/v2/country/${encodeURIComponent(country)}/indicator/${encodeURIComponent(indicator)}`;
    const data = await json(path, { format: 'json', ...(year ? { date: year } : { mrv: '5' }) });
    const rows = data[1] ?? [];
    return rows.length ? [item(rows[0].indicator?.value, `https://data.worldbank.org/indicator/${encodeURIComponent(indicator)}?locations=${encodeURIComponent(country)}`, ...rows.slice(0, 5).map((row: RecordData) => `${row.country?.value || country}, ${row.date}: ${row.indicator?.value || indicator} = ${row.value ?? 'missing'}`))] : [];
  } },
  { id: 'bls', label: 'BLS US jobs prices wages', hint: 'Supply a BLS series ID, e.g. CUUR0000SA0 (US CPI).', async lookup(query) {
    if (!/^[A-Z0-9]{5,30}$/i.test(query)) throw new InvalidQuery('Supply one BLS series ID.');
    const data = await json('https://api.bls.gov/publicAPI/v1/timeseries/data/' + query);
    const rows = data.Results?.series?.[0]?.data ?? [];
    return rows.length ? [item('BLS series ' + query, 'https://data.bls.gov/timeseries/' + query, recent(rows, row => `${row.year} ${row.periodName}: ${row.value}`))] : [];
  } },
  { id: 'eurostat', label: 'Eurostat EU statistics', hint: 'DATASET|GEO|YEAR, e.g. demo_pjan|DE|2024 (population).', async lookup(query) {
    const [dataset, geo, year] = fields(query, 3);
    const filters: Record<string, string> = { geo, time: year, lang: 'en' };
    if (dataset === 'demo_pjan') Object.assign(filters, { age: 'TOTAL', sex: 'T' });
    const data = await json('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/' + encodeURIComponent(dataset), filters).catch(error => {
      if (error instanceof HttpError && [400, 404, 422].includes(error.status)) {
        throw new InvalidQuery('Eurostat rejected the dataset or filters. Check the dataset ID, geography code, and year.');
      }
      throw error;
    });
    const values = Object.values(data.value ?? {});
    return values.length ? [item(data.label || dataset, 'https://ec.europa.eu/eurostat/databrowser/view/' + encodeURIComponent(dataset) + '/default/table', values.length === 1 ? `${data.dimension?.geo?.category?.label?.[geo] || geo}, ${year}: ${data.label || dataset} = ${values[0]}` : `${values.length} observations across dimensions. Further filters needed for a single figure.`)] : [];
  } },
  { id: 'oecd', label: 'OECD international statistics', hint: 'FLOW|SERIES, e.g. OECD.SDD.NAD,DSD_NAMAIN10@DF_TABLE1,1.0|USA.A.B1GQ.', async lookup(query) {
    const [flow, series] = fields(query, 2);
    const url = 'https://sdmx.oecd.org/public/rest/v1/data/' + encodeURIComponent(flow) + '/' + encodeURIComponent(series);
    const response = await fetchData(url, { lastNObservations: '3', format: 'csvfile' });
    const csv = (await response.text()).trim().split('\n');
    return csv.length > 1 ? [item('OECD ' + series, url, csv.slice(0, 4).join('\n').slice(0, 1800))] : [];
  } },
  { id: 'usgs', label: 'USGS earthquakes', hint: 'START|END|MIN_MAG, dates YYYY-MM-DD, e.g. 2024-01-01|2024-01-31|6.', async lookup(query) {
    const [starttime, endtime, minmagnitude] = fields(query, 3);
    const data = await json('https://earthquake.usgs.gov/fdsnws/event/1/query', { format: 'geojson', starttime, endtime: endtime + 'T23:59:59.999Z', minmagnitude, limit: '5', orderby: 'magnitude' });
    return (data.features ?? []).map(({ properties: row }: RecordData) => item(row.title, row.url, new Date(row.time).toISOString()));
  } },
  { id: 'nws', label: 'NWS US forecasts', hint: 'LAT|LON in decimal degrees for a US location, e.g. 35.99|-78.90.', async lookup(query) {
    const [lat, lon] = fields(query, 2);
    if (![lat, lon].every(value => /^-?\d+(\.\d+)?$/.test(value))) throw new InvalidQuery('Supply numeric coordinates.');
    const point = await json(`https://api.weather.gov/points/${lat},${lon}`);
    const forecastUrl = new URL(point.properties?.forecast);
    if (forecastUrl.origin !== 'https://api.weather.gov') throw new Error('No NWS forecast endpoint was returned.');
    const data = await json(forecastUrl.href);
    const periods = data.properties?.periods ?? [];
    return periods.length ? [item(`NWS forecast ${lat}, ${lon}`, forecastUrl.href, ...periods.slice(0, 5).map((row: RecordData) => `${row.name} (${String(row.startTime).slice(0, 10)}), ${lat}, ${lon}: ${row.shortForecast}, ${row.temperature} °${row.temperatureUnit}`))] : [];
  } },
  { id: 'openmeteo', label: 'Open-Meteo global weather', hint: 'LAT|LON in decimal degrees, e.g. 35.99|-78.90.', async lookup(query) {
    const [latitude, longitude] = fields(query, 2);
    const data = await json('https://api.open-meteo.com/v1/forecast', { latitude, longitude, current: 'temperature_2m,precipitation,wind_speed_10m' });
    const current = data.current;
    return current ? [item(`Open-Meteo ${latitude}, ${longitude}`, 'https://open-meteo.com/', current.time, `Temperature ${current.temperature_2m} °C, precipitation ${current.precipitation} mm, wind ${current.wind_speed_10m} km/h`)] : [];
  } },
  keywords('gbif', 'GBIF species occurrence records', async query => {
    const data = await json('https://api.gbif.org/v1/occurrence/search', { scientificName: query, limit: '5' });
    return (data.results ?? []).map((row: RecordData) => item(row.scientificName, 'https://www.gbif.org/occurrence/' + row.key, row.country, row.locality, row.eventDate));
  }),
  keywords('inaturalist', 'iNaturalist wildlife observations', async query => {
    const data = await json('https://api.inaturalist.org/v1/observations', { taxon_name: query, per_page: '5', quality_grade: 'research' });
    return (data.results ?? []).map((row: RecordData) => item(row.taxon?.name, 'https://www.inaturalist.org/observations/' + row.id, row.observed_on, row.place_guess));
  }),
];

const groups = [
  { label: 'Reference, definitions, general knowledge and travel', ids: ['wikipedia', 'wiktionary', 'wikibooks', 'wikisource', 'wikivoyage', 'commons', 'wikidata'] },
  { label: 'Scientific papers and research datasets', ids: ['europepmc', 'pubmed', 'arxiv', 'crossref', 'datacite', 'dblp'] },
  { label: 'Books, history and archives', ids: ['openlibrary', 'gutendex', 'loc', 'archive'] },
  { label: 'Economic and population statistics', ids: ['worldbank', 'bls', 'eurostat', 'oecd'] },
  { label: 'Weather forecasts and earthquakes', ids: ['nws', 'openmeteo', 'usgs'] },
  { label: 'Species and wildlife observations', ids: ['gbif', 'inaturalist'] },
];

export const sourceGroups = groups.map(group => ({
  label: group.label,
  tools: group.ids.map(id => tools.find(tool => tool.id === id)!),
}));

export async function searchSources(tool: Tool, query: string, seen: Set<string>): Promise<Source[]> {
  const used = new Set(seen);
  return (await tool.lookup(query)).filter(source => {
    if (!safeSource(source) || used.has(source.url)) return false;
    used.add(source.url);
    return true;
  }).slice(0, 5);
}
