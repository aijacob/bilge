// Post or update one pull request comment with the bilge report. The comment
// carries a hidden marker so later runs edit it in place instead of stacking.
import fs from 'node:fs';

const MARKER = '<!-- bilge-report -->';
const env = process.env;
const token = env.BILGE_TOKEN;
const repo = env.GITHUB_REPOSITORY;
const api = env.GITHUB_API_URL || 'https://api.github.com';

/**
 * @param {string} event path to the event payload
 */
function prNumber(event) {
  try {
    const e = JSON.parse(fs.readFileSync(event, 'utf8'));
    return e.pull_request?.number || null;
  } catch {
    return null;
  }
}

/**
 * @param {string} url
 * @param {RequestInit} [init]
 */
async function gh(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${url}: ${res.status} ${await res.text()}`);
  return res;
}

async function main() {
  const number = env.GITHUB_EVENT_PATH ? prNumber(env.GITHUB_EVENT_PATH) : null;
  if (!number || !token || !repo) {
    console.log('bilge: not a pull request event (or no token), skipping the comment.');
    return;
  }
  const md = fs.readFileSync(env.BILGE_MD_FILE || 'bilge.md', 'utf8');
  const clean = /No dead files, exports or dependencies found/.test(md);
  const body = `${MARKER}\n${md}`;

  /** @type {any} */
  let existing = null;
  for (let page = 1; page <= 20 && !existing; page++) {
    const res = await gh(`${api}/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    const comments = /** @type {any[]} */ (await res.json());
    existing = comments.find((c) => typeof c.body === 'string' && c.body.startsWith(MARKER));
    if (comments.length < 100) break;
  }
  if (existing) {
    await gh(`${api}/repos/${repo}/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body }) });
    console.log(`bilge: updated comment ${existing.html_url}`);
  } else if (!clean) {
    const res = await gh(`${api}/repos/${repo}/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
    console.log(`bilge: posted comment ${(await res.json()).html_url}`);
  } else {
    console.log('bilge: nothing to report, no comment posted.');
  }
}

main().catch((e) => {
  // A comment failure should not hide the report itself.
  console.log(`::warning::bilge could not post the pull request comment: ${e.message}`);
});
