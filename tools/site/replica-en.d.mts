// Types de tools/site/replica-en.mjs (version anglaise du site d'IAM REPLICA), pour les tests
export type Dictionnaire = { texte: Record<string, string>; scripts: Record<string, string> }
export function keyOf(s: string): string
export function englishPage(html: string, opts: { host: string; dict: Dictionnaire }): { html: string; missing: string[] }
export function hreflang(host: string): string
