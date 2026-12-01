import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { extractJson } from './completion.mjs';
const exec = promisify(execFile);
export async function github(args, cwd, signal) {
  try {
    const { stdout } = await exec('gh', args, { cwd, signal, timeout: 120000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1' } });
    return JSON.parse(stdout);
  } catch (error) {
    // Do not expose CLI arguments (which can contain private issue drafts) or raw environment data.
    throw new Error(error.code === 'ENOENT' ? 'Install gh on the Fleet core and authenticate it.' : 'GitHub CLI request failed; check core authentication, repository access, and connectivity.');
  }
}
export const list = async (call, endpoint, query = "") => (await call(['api', '--hostname', 'github.com', '--paginate', '--slurp', `${endpoint}?per_page=100&${query}`])).flat();
export const issues = rows => rows.filter(row => !row.pull_request);
export function shortlist(theme, rows) {
  const terms = new Set(words(theme));
  return issues(rows).map(row => {
    const title = new Set(words(row.title));
    const body = new Set(words(row.body ?? ''));
    return { row, score: [...terms].reduce((n, term) => n + (title.has(term) ? 4 : body.has(term) ? 1 : 0), 0) };
  }).filter(item => item.score > 0).sort((a,b) => b.score - a.score).slice(0, 35).map(({row}) => ({ number: row.number, title: row.title, state: row.state, url: row.html_url, excerpt: (row.body ?? '').slice(0, 900) }));
}
const common = new Set('about after also and are can could for from have into issue should that the their them then there this want what when where which with would you your'.split(' '));
function words(text) { return (text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(word => !common.has(word)); }
export const markerFor = (digest) => `<!-- fleet-issue:${digest} -->`;
export const findReceipt = (rows, marker) => issues(rows).find(row => row.body?.endsWith(`\n${marker}`));
export function draftFrom(answer, labels) {
  const value = extractJson(answer);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Investigation did not return a valid issue draft.');
  if (typeof value.title !== 'string' || !value.title.trim() || /[\r\n]/.test(value.title) || value.title.length > 200 || typeof value.body !== 'string' || !value.body.trim() || value.body.length > 50000 || !Array.isArray(value.labels)) throw new Error('Investigation did not return a valid issue draft.');
  const questions = value.openQuestions ?? [];
  if (!Array.isArray(questions) || questions.length > 20 || questions.some(q => typeof q !== 'string' || !q.trim() || q.length > 1000)) throw new Error('Investigation returned invalid open questions.');
  return { openQuestions: questions.map(q => q.trim()), title: value.title.trim(), body: value.body.trim(), labels: [...new Set(value.labels.filter(label => labels.includes(label)))].slice(0, 5) };
}
