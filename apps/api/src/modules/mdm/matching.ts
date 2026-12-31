export function normalizeMerchantDescriptor(raw: string) {
  const value = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
  // POS exports often end in a three-letter terminal location and a numeric ID.
  const cleaned = /^pos /.test(value)
    ? value.replace(/^(pos .+? .+?) [a-z]{3} \d{4,}$/, '$1')
    : value;
  return cleaned
    .replace(/^(?:(?:upi|pos|imps|neft|ach|dr|cr|debit|credit|purchase|payment|autopay|txn) )+/, '')
    .replace(/^\d{5,}(?: |$)/, '')
    .replace(/(?:^| )(?:(?:terminal|tid|ref|txn) )?\d{4,}$/, '')
    .trim();
}

export function decide(scores: number[]) {
  const best = scores[0] ?? 0;
  if (best < 0.55) return 'PROPOSE';
  return best >= 0.85 && best !== scores[1] ? 'AUTO_MATCHED' : 'NEEDS_REVIEW';
}
