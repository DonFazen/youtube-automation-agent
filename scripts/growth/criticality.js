'use strict';

const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

// GitHub can provide rel=next without rel=last. Let gh follow the cursor,
// return one compact row per record and never log issue or comment bodies.
function rows(endpoint, run = execFileSync) {
  return run('gh', ['api', '--paginate', endpoint, '--jq',
    '.[] | [.id, (.state // "comment")] | @tsv'], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
  });
}

function uniqueRows(text, allowed) {
  const records = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const [id, state, ...extra] = line.split('\t');
    if (!/^\d+$/.test(id) || !allowed.includes(state) || extra.length) throw Error('Invalid API row');
    records.set(id, state);
  }
  return records;
}

function activity(issues, comments) {
  const items = uniqueRows(issues, ['open', 'closed']);
  const count = uniqueRows(comments, ['comment']).size;
  return {
    updated: items.size,
    closed: [...items.values()].filter(value => value === 'closed').length,
    comments: count,
    frequency: items.size ? Math.round((count / items.size) * 100) / 100 : 0
  };
}

// Keep the dependency-free estimate for offline checks against v2.0.4.
// This comparison is for historical reports only. CI reads the CLI default_score directly.
const config = [
  ['created_since', 120, 1], ['updated_since', 120, 1],
  ['contributor_count', 5000, 2], ['org_count', 10, 1],
  ['commit_frequency', 1000, 1], ['recent_release_count', 26, 0.5],
  ['updated_issues_count', 5000, 0.5], ['closed_issues_count', 5000, 0.5],
  ['issue_comment_frequency', 15, 1], ['github_mention_count', 500000, 2]
];
const columns = config.map(([key]) => 'legacy.' + key);
const scorer = 'github.com/ossf/criticality_score/v2/cmd/scorer@v2.0.4';

function parseSignals(raw) {
  const required = [...columns, 'default_score'];
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const index = line.indexOf(':');
    if (index < 0) continue;
    const key = line.slice(0, index).trim();
    if (!required.includes(key)) continue;
    if (Object.hasOwn(values, key)) throw Error('Duplicate scoring key: ' + key);
    const value = line.slice(index + 1).trim();
    if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) {
      throw Error('Missing or invalid signal ' + key);
    }
    values[key] = Number(value);
  }
  for (const key of required) {
    if (!Object.hasOwn(values, key)) throw Error('Missing or invalid signal ' + key);
  }
  return values;
}

function score(fields) {
  let sum = 0, weights = 0;
  for (const [key, limit, weight] of config) {
    const value = Math.min(fields['legacy.' + key], limit);
    sum += weight * Math.log1p(key === 'updated_since' ? limit - value : value) / Math.log1p(limit);
    weights += weight;
  }
  return (sum / weights).toFixed(5);
}

function withActivity(fields, counts) {
  const { updated, closed, frequency } = counts;
  if (![updated, closed].every(n => Number.isSafeInteger(n) && n >= 0) || closed > updated ||
      !Number.isFinite(frequency) || frequency < 0 || (updated === 0 && frequency !== 0)) {
    throw Error('Invalid activity counts');
  }
  return {
    ...fields,
    'legacy.updated_issues_count': updated,
    'legacy.closed_issues_count': closed,
    'legacy.issue_comment_frequency': frequency
  };
}

function estimate(raw, counts) {
  const fields = parseSignals(raw);
  if (Number(score(fields)) !== fields.default_score) throw Error('Unexpected upstream scoring result');
  return score(withActivity(fields, counts));
}

function runScorer(csv) {
  // The scorer needs no GitHub credentials. It only receives numeric signals.
  const { PATH, HOME, GOPATH, GOCACHE, GOMODCACHE, TMPDIR } = process.env;
  return execFileSync('go', ['run', scorer, '-column', 'score', '-'], {
    env: { PATH, HOME, GOPATH, GOCACHE, GOMODCACHE, TMPDIR },
    input: csv, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']
  });
}

function rescore(raw, counts, run = runScorer) {
  const fields = parseSignals(raw);
  const expected = estimate(raw, counts);
  const records = { original: fields, paginated: withActivity(fields, counts) };
  const header = ['source', ...columns].join(',');
  const rows = Object.entries(records).map(([label, data]) =>
    [label, ...columns.map(key => data[key])].join(','));
  // cmd/scorer sorts by score. Match each returned row by its inputs, not its position.
  const [outHeader, ...output] = run([header, ...rows, ''].join('\n')).trim().split(/\r?\n/);
  if (outHeader !== header + ',score' || output.length !== 2) throw Error('Invalid OpenSSF output');
  const [original, paginated] = rows.map(row => {
    const match = output.find(line => line.startsWith(row + ','));
    const value = match?.slice(row.length + 1);
    if (!/^[01]\.\d{5}$/.test(value) || Number(value) > 1) throw Error('Missing OpenSSF result');
    return value;
  });
  if (Number(original) !== fields.default_score || paginated !== expected) {
    throw Error('OpenSSF verification mismatch');
  }
  return { original, paginated };
}

// Reproduce the collector's one-row probe without logging headers, cursors or bodies.
function pageLinks(headers) {
  const links = headers.split(/\r?\n\r?\n/)[0].split(/\r?\n/).filter(line => /^link:/i.test(line)).join(',');
  return { next: /;\s*rel="next"/i.test(links), last: /;\s*rel="last"/i.test(links) };
}

function collect(repo, since, fetchRows = rows) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw Error('Set GITHUB_REPOSITORY to owner/repo');
  const endpoint = 'repos/' + repo + '/issues';
  const query = 'since=' + since + '&per_page=100';
  return activity(fetchRows(endpoint + '?state=all&' + query), fetchRows(endpoint + '/comments?' + query));
}

// Historical comparison for collector output from before the pagination fix.
function verifiedReport(raw, counts, since, links, run) {
  const fields = parseSignals(raw);
  const result = rescore(raw, counts, run);
  const compare = [
    ['Updated issues and PRs', 'updated_issues_count', counts.updated],
    ['Closed among those records', 'closed_issues_count', counts.closed],
    ['Conversation comments per record', 'issue_comment_frequency', counts.frequency]
  ];
  const changed = compare.some(([,key,value]) => fields['legacy.' + key] !== value);
  const report = [
    '## Repository criticality · ' + result.paginated,
    '',
    'OpenSSF v2.0.4 default weights with paginated GitHub activity. The 90-day window starts at ' + since + ' (UTC).',
    '',
    'Signal | All pages | Raw collector',
    '--- | ---: | ---:',
    ...compare.map(([name, key, value]) => [name, value, fields['legacy.' + key]].join(' | ')),
    'Score | **' + result.paginated + '** | ' + result.original,
    '',
    counts.comments + ' conversation comments counted. The remaining seven inputs are unchanged. deps.dev is disabled.',
    ''
  ];
  if (changed && links.some(link => link.next && !link.last)) {
    report.push('GitHub supplied a next page without a last page. The raw collector can miss records in that case. The repository count follows every next link and counts distinct IDs.', '');
  } else if (changed) {
    report.push('The collector and paginated counts differ. Compare the inputs and collection times before attributing the difference to pagination.', '');
  }
  report.push('This run does not change scores calculated independently by external services.',
    '', '<details><summary>Raw collector diagnostics</summary>', '');
  for (const {name,next,last} of links) {
    report.push(name + ' pagination · next link ' + (next ? 'present' : 'absent') +
      ', last link ' + (last ? 'present' : 'absent') + '.', '');
  }
  report.push('```', ...columns.map(key => key + ': ' + fields[key]), 'raw_collector_score: ' + result.original, '```', '</details>');
  return {
    markdown: report.join('\n'),
    outputs: 'repository_score=' + result.paginated + '\nraw_collector_score=' + result.original + '\n'
  };
}

// The live command treats GitHub CLI as an independent cross-check only.
// Never replace a collector signal or substitute a recalculated score here.
function collectorReport(raw, counts, since) {
  const fields = parseSignals(raw);
  const keys = [
    ['Updated issues and PRs', 'updated_issues_count', counts.updated],
    ['Closed among those records', 'closed_issues_count', counts.closed],
    ['Conversation comments per record', 'issue_comment_frequency', counts.frequency]
  ];
  for (const [, key, actual] of keys) {
    const value = fields['legacy.' + key];
    if (value !== actual) {
      throw Error(`Collector mismatch for ${key}. OpenSSF returned ${value}, GitHub returned ${actual}. Check for changes during the run and retry.`);
    }
  }
  const score = raw.match(/^default_score:[ \t]+([01]\.\d{5})[ \t]*\r?$/m)?.[1];
  if (!score || Number(score) > 1) throw Error('Invalid OpenSSF default_score');
  const lines = [
    '## OpenSSF Criticality Score · ' + score,
    '',
    'Local build of v2.0.4 with GitHub pagination fixed. This is the CLI default_score with upstream weights and deps.dev disabled.',
    '',
    'Signal | OpenSSF collector | GitHub verification',
    '--- | ---: | ---:',
    ...keys.map(([title,key,value]) => [title, fields['legacy.' + key], value].join(' | ')),
    '',
    counts.comments + ' conversation comments found across all pages. The 90-day verification window starts at ' + since + ' (UTC).',
    '',
    'External services that use other builds may return different scores.',
    '', '<details><summary>Direct CLI output</summary>', '', '```',
    ...columns.map(key => key + ': ' + fields[key]), 'default_score: ' + score,
    '```', '</details>'
  ];
  return { markdown: lines.join('\n'), outputs: 'repository_score=' + score + '\nraw_collector_score=' + score + '\n' };
}

if (require.main === module) {
  const since = new Date(Date.now() - 90 * 86400000).toISOString().split('.')[0] + 'Z';
  const repo = process.env.GITHUB_REPOSITORY;
  const verify = process.env.GITHUB_ACTIONS === 'true' || process.argv.includes('--verify');
  const file = process.argv[2];
  if (verify && (!file || file.startsWith('--'))) throw Error('Supply the raw collector output for verification');
  const counts = collect(repo, since);
  if (verify) {
    const raw = fs.readFileSync(file, 'utf8');
    const report = collectorReport(raw, counts, since);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, report.outputs);
    console.log(report.markdown);
  } else {
    console.log('90 days since ' + since + ' (UTC). Includes pull requests and their conversation comments.');
    console.log('Updated records | Closed among updated | Comments | Comments per record');
    console.log('--- | --- | --- | ---');
    console.log([counts.updated,counts.closed,counts.comments,counts.frequency].join(' | '));
    if (file) console.log('Local estimate using counted rows: **' + estimate(fs.readFileSync(file,'utf8'), counts) + '**.');
  }
}
module.exports = { collectorReport, activity, estimate, collect, pageLinks, rescore, rows, verifiedReport };
