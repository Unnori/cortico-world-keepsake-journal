/**
 * Deterministically converts local Phosphor Duotone SVG files under
 * `assets/icons/phosphor/*-duotone.svg` into pure path-array data in
 * `src/ui/phosphor-data.ts` so browser code renders them via `createElementNS`
 * with zero `innerHTML`, zero runtime fetch, and full CSP compliance.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svgDir = join(root, 'assets', 'icons', 'phosphor');
const outFile = join(root, 'src', 'ui', 'phosphor-data.ts');

const files = readdirSync(svgDir)
  .filter((name) => name.endsWith('-duotone.svg'))
  .sort();

if (files.length === 0) {
  throw new Error(`No *-duotone.svg files found in ${svgDir}`);
}

const entries = [];
for (const file of files) {
  const id = file.replace(/-duotone\.svg$/, '');
  const raw = readFileSync(join(svgDir, file), 'utf8').trim();
  const pathMatches = [...raw.matchAll(/<path\b([^>]*)\/?>(?:<\/path>)?/g)];
  if (pathMatches.length === 0) {
    throw new Error(`Unexpected SVG without <path> elements: ${file}`);
  }
  const paths = pathMatches.map((m) => {
    const attrs = m[1];
    const dMatch = /\bd="([^"]+)"/.exec(attrs);
    if (!dMatch) throw new Error(`Missing path d attribute in ${file}`);
    const opMatch = /\bopacity="([^"]+)"/.exec(attrs);
    return opMatch ? [dMatch[1], opMatch[1]] : [dMatch[1]];
  });
  entries.push([id, paths]);
}

const lines = [
  '/* eslint-disable */',
  '// Auto-generated from assets/icons/phosphor/*-duotone.svg by scripts/sync-phosphor-icons.mjs',
  '// Source: Phosphor Icons (@phosphor-icons/core@2.1.1, MIT License) — see ASSETS_LICENSE.md',
  '',
  'export type PhosphorPath = readonly [d: string] | readonly [d: string, opacity: string];',
  '',
  'export const PHOSPHOR_DUOTONE = {',
];

for (const [id, paths] of entries) {
  lines.push(`  ${JSON.stringify(id)}: ${JSON.stringify(paths)},`);
}

lines.push(
  '} as const satisfies Record<string, readonly PhosphorPath[]>;',
  '',
  'export type PhosphorIconId = keyof typeof PHOSPHOR_DUOTONE;',
  '',
);

writeFileSync(outFile, lines.join('\n'), 'utf8');
console.log(`Synced ${entries.length} Phosphor Duotone icons -> src/ui/phosphor-data.ts`);
