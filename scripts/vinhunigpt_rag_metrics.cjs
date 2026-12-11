const fs = require('node:fs');
const root = 'reports/pilot-hardening';
const files = fs.readdirSync(root + '/evidence').filter(file =>
  /-(?:full-rag|new-rag-(?:dev|holdout|holdout-next|holdout-final|holdout-fresh|holdout-r\d+))\.ndjson$/.test(file));
const rate = (part, total) => total ? (part / total).toFixed(4) : '';
const discounted = ranks => ranks.reduce((total, rank) => total + 1 / Math.log2(rank + 2), 0);
const header = [
  'file', 'executed', 'expected_source_cases', 'refusal_cases', 'all_locators_at_5', 'all_locators_at_10',
  'mrr', 'ndcg_at_5', 'correct_refusal', 'incorrect_refusal', 'opened_citations', 'citation_count',
  'successful_ttf_p50_ms', 'observed_total_p95_ms', 'timeouts', 'locator_or_refusal_pass',
];
const lines = [header.join('\t')];
for (const file of files) {
  const rows = fs.readFileSync(root + '/evidence/' + file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  let expectedSources = 0, refusals = 0, at5 = 0, at10 = 0, mrr = 0, ndcg = 0;
  let correctRefusal = 0, incorrectRefusal = 0, opened = 0, citationCount = 0;
  const times = [], ttf = [];
  for (const row of rows) {
    const citations = row.evidence ?? row.citations ?? [];
    const needsRefusal = row.expected_locator ? ['no-evidence','422'].includes(row.expected_locator) : !row.expected?.length;
    if (row.ms !== undefined) times.push(row.ms);
    if (row.ended && !row.error && row.ttft !== undefined) ttf.push(row.ttft);
    citationCount += citations.length;
    opened += citations.filter(c => c.status === 200).length;
    if (needsRefusal) {
      refusals++;
      if (!citations.length && (row.refusal || row.status === 422)) correctRefusal++;
      continue;
    }
    expectedSources++;
    if (row.refusal || row.status === 422) incorrectRefusal++;
    const matches = row.expected_locator ? row.matches ?? row.expected_locator.split('+').map(() => -1) :
      row.expected.map(label => citations.findIndex(c => c.label === label));
    const ranks = [...new Set(matches.filter(rank => rank >= 0))].sort((a, b) => a - b);
    if (matches.every(rank => rank >= 0 && rank < 5)) at5++;
    if (matches.every(rank => rank >= 0 && rank < 10)) at10++;
    if (ranks.length) mrr += 1 / (ranks[0] + 1);
    ndcg += discounted(ranks.filter(rank => rank < 5)) / discounted(matches.slice(0, 5).map((_, index) => index));
  }
  const quantile = (values, fraction) => values.sort((a, b) => a-b)[Math.max(0, Math.ceil(fraction*values.length)-1)] ?? '';
  lines.push([file, rows.length, expectedSources, refusals, rate(at5, expectedSources), rate(at10, expectedSources),
    rate(mrr, expectedSources), rate(ndcg, expectedSources), rate(correctRefusal, refusals),
    rate(incorrectRefusal, expectedSources), opened, citationCount, quantile(ttf, .5), quantile(times, .95),
    rows.filter(row => /timeout/i.test(row.detail ?? row.error ?? '')).length,
    rows.filter(row => ['PASS','LOCATOR_PASS'].includes(row.result)).length].join('\t'));
}
fs.writeFileSync(root + '/RAG_METRICS.tsv', lines.join('\n')+'\n');
