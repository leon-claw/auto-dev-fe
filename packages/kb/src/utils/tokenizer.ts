const CJK_RUN_RE = /[\u4e00-\u9fff]+/g;
const LATIN_RUN_RE = /[a-zA-Z0-9]+/g;

export function hasChinese(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

/**
 * Custom Chinese bigram + Latin/number/route-segment tokenizer for MiniSearch (DESIGN.md §9.5).
 */
export function tokenizeText(input: string): string[] {
  if (!input) return [];
  const tokens: string[] = [];

  // Extract Chinese characters as bigrams (plus unigram if length === 1, and full run if short <= 4)
  for (const match of input.matchAll(CJK_RUN_RE)) {
    const run = match[0];
    if (run.length === 1) {
      tokens.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        tokens.push(run.slice(i, i + 2));
      }
      if (run.length >= 2 && run.length <= 6) {
        tokens.push(run);
      }
    }
  }

  // Extract English words, camelCase splits, and numbers
  for (const match of input.matchAll(LATIN_RUN_RE)) {
    const raw = match[0];
    const lower = raw.toLowerCase();
    if (lower.length >= 2 || /^\d+$/.test(lower)) {
      tokens.push(lower);
    }
    // Split camelCase / PascalCase
    const camelParts = raw.replace(/([a-z])([A-Z])/g, "$1 $2").split(/\s+/);
    if (camelParts.length > 1) {
      for (const p of camelParts) {
        const pl = p.toLowerCase();
        if (pl.length >= 2) {
          tokens.push(pl);
        }
      }
    }
  }

  // Keep normalized route-like segments intact when present
  const routeRe = /\/[a-zA-Z0-9_:/-]+/g;
  for (const match of input.matchAll(routeRe)) {
    const seg = match[0].toLowerCase();
    if (seg.length > 1) {
      tokens.push(seg);
    }
  }

  return tokens;
}
