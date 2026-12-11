const fs = require('node:fs');
const path = require('node:path');

const base = 'reports/pilot-hardening';
const evidence = path.join(base, 'evidence');
const normalize = (text) => String(text ?? '').normalize('NFC').toLowerCase()
  .replace(/\\(?=[[*_~`<>!.()\]])/g, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
const cases = [];
const allClaims = [];
for (const file of fs.readdirSync(evidence).filter(name => /-(?:full-rag|new-rag-(?:dev|holdout|holdout-next|holdout-final|holdout-fresh|holdout-r\d+|targeted))\.ndjson$/.test(name))) {
  const rows = fs.readFileSync(path.join(evidence, file), 'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
  for (const row of rows) {
    const references = row.evidence ?? row.citations ?? [];
    const clauses = [];
    for (const line of String(row.answer ?? '').split('\n')) {
      const text = line.replace(/^\s*(?:[-*]\s+|#{1,6}\s+)/, '').trim();
      if (!text || /^(?:Ý\s+\d+\s+—|Trích đoạn liên quan từ|Các đoạn có căn cứ cho từng ý)/i.test(text)) continue;
      if (row.refusal && !references.length) {
        clauses.push({ text, refs: [], status: 'REVIEW_ABSTENTION' });
        continue;
      }
      let last = 0;
      for (const match of text.matchAll(/(?:\s*\[\d+\])+/g)) {
        const claim = text.slice(last, match.index).trim();
        last = match.index + match[0].length;
        if (!claim) continue;
        const refs = [...match[0].matchAll(/\[(\d+)\]/g)].map(ref => Number(ref[1]));
        const quoted = normalize(claim).replace(/^[ ,.;]+|[ ,.;]+$/g, '');
        const exact = quoted.length >= 12 && refs.some(index => {
          const reference = references[index - 1];
          return reference?.status === 200 && normalize(reference.text).includes(quoted);
        });
        clauses.push({ text: claim, refs, status: exact ? 'EXACT_QUOTE' : 'REVIEW_CITED' });
      }
      const trailing = text.slice(last).trim();
      if (trailing.length >= 12) clauses.push({ text: trailing, refs: [], status: 'REVIEW_UNCITED' });
    }
    const counts = Object.fromEntries(['EXACT_QUOTE', 'REVIEW_CITED', 'REVIEW_UNCITED', 'REVIEW_ABSTENTION']
      .map(key => [key, clauses.filter(claim => claim.status === key).length]));
    cases.push({ id: row.id, file, question: row.question, expected: row.expected_locator ?? row.expected?.join('+'),
      origin: row.origin, retrieval: row.result, ...counts, ms: row.ms });
    allClaims.push({ id: row.id, file, claims: clauses, contentCompleteness: 'REVIEW' });
  }
}
const fields = ['id', 'file', 'question', 'expected', 'origin', 'retrieval', 'EXACT_QUOTE', 'REVIEW_CITED',
  'REVIEW_UNCITED', 'REVIEW_ABSTENTION', 'ms'];
const evaluation = cases.map(row => fields.map(field => {
  const value = row[field] ?? '';
  if (field === 'ms' && value === '') return 'NA';
  return String(value).replace(/[\r\n\t]+/g, ' ');
}).join('\t'));
fs.writeFileSync(path.join(base, 'RAG_EVALUATION.tsv'), [fields.join('\t'), ...evaluation].join('\n')+'\n');
fs.writeFileSync(path.join(evidence, 'rag-claim-audit.ndjson'), allClaims.map(row => JSON.stringify(row)).join('\n')+'\n');
for (const file of new Set(cases.map(row => row.file))) {
  const rows = cases.filter(row => row.file === file);
  console.log(JSON.stringify({ file, questions: rows.length, positiveLocations: rows.filter(row => row.retrieval?.endsWith('PASS')).length,
    exact: rows.reduce((sum, row) => sum + row.EXACT_QUOTE, 0),
    review: rows.reduce((sum, row) => sum + row.REVIEW_CITED + row.REVIEW_UNCITED + row.REVIEW_ABSTENTION, 0) }));
}
