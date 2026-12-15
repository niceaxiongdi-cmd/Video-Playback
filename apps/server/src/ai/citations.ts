export type Citation = { id: string; number: number; section: string; title: string; excerpt: string; source: string; url: string; cited?: boolean };
export function referenced(text: string, citations: Citation[] = []) {
  if (!citations.length) return { text };
  const valid = new Set(citations.map(c => c.number));
  const cleaned = citations.length ? text.replace(/\[(\d{1,3})\]/g, (full, n) => valid.has(Number(n)) ? full : '') : text;
  return { text: cleaned, citations: citations.map(c => ({ ...c, cited: cleaned.includes('[' + c.number + ']') })) };
}
