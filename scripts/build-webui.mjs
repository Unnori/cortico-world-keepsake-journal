/**
 * Unnori 标准内容哈希 WebUI + 独立手机端构建脚本。
 *
 * 1. 宿主面板产物产出 12 位 SHA-256 哈希文件名 `dist/webui-<12hex>.js` / `dist/webui-<12hex>.css`，
 *    原子更新 `package.json` 的 `cortico.webUiClient` / `cortico.webUiStyle` 与 `files[]`，并清理旧哈希产物；
 * 2. 同时产出独立手机/局域网网页资产 `dist/journal.js` / `dist/journal.css` 供 `src/server.ts` 加载；
 * 3. 严格校验浏览器包内不含任何 `cortico/*` 运行时 import。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const rootUrl = new URL('../', import.meta.url);
const distUrl = new URL('dist/', rootUrl);

const normalizeLf = (text) => text.replace(/\r\n?/g, '\n');
const digest12 = (text) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);

const [hostRes, mobileRes] = await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: ['src/webui/client.ts'],
    outfile: 'dist/webui.js',
    external: ['cortico', 'cortico/*'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'silent',
  }),
  build({
    absWorkingDir: root,
    entryPoints: ['src/mobile/client.ts'],
    outfile: 'dist/journal.js',
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    logLevel: 'silent',
  }),
]);

const hostJsFile = hostRes.outputFiles.find((f) => f.path.endsWith('.js'));
const hostCssFile = hostRes.outputFiles.find((f) => f.path.endsWith('.css'));
const mobileJsFile = mobileRes.outputFiles.find((f) => f.path.endsWith('.js'));
const mobileCssFile = mobileRes.outputFiles.find((f) => f.path.endsWith('.css'));

if (!hostJsFile || !hostCssFile || !mobileJsFile || !mobileCssFile) {
  throw new Error('esbuild did not produce all expected host/mobile JS and CSS bundles.');
}

const hostJs = normalizeLf(hostJsFile.text);
const hostCss = normalizeLf(hostCssFile.text);
const mobileJs = normalizeLf(mobileJsFile.text);
const mobileCss = normalizeLf(mobileCssFile.text);

if (/\bfrom\s*['"]cortico\//.test(hostJs) || /\bimport\s*\(\s*['"]cortico\//.test(hostJs)) {
  throw new Error('Browser bundle must not contain runtime imports from cortico/* (use import type only).');
}

const jsName = `webui-${digest12(hostJs)}.js`;
const cssName = `webui-${digest12(hostCss)}.css`;

mkdirSync(distUrl, { recursive: true });
writeFileSync(new URL(jsName, distUrl), hostJs, 'utf8');
writeFileSync(new URL(cssName, distUrl), hostCss, 'utf8');
writeFileSync(new URL('journal.js', distUrl), mobileJs, 'utf8');
writeFileSync(new URL('journal.css', distUrl), mobileCss, 'utf8');

const manifestPath = new URL('package.json', rootUrl);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.cortico = manifest.cortico ?? {};
manifest.cortico.webUiClient = `dist/${jsName}`;
manifest.cortico.webUiStyle = `dist/${cssName}`;

if (Array.isArray(manifest.files)) {
  manifest.files = manifest.files.filter((p) => p !== 'dist' && !p.startsWith('dist/'));
  const distEntries = [
    manifest.cortico.webUiClient,
    manifest.cortico.webUiStyle,
    'dist/journal.js',
    'dist/journal.css',
  ];
  const insertAt = Math.min(2, manifest.files.length);
  manifest.files.splice(insertAt, 0, ...distEntries);
}

const tmpManifest = new URL('package.json.webui-tmp', rootUrl);
writeFileSync(tmpManifest, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
renameSync(tmpManifest, manifestPath);

// Remove stale unhashed or previous hashed webui bundles.
for (const name of readdirSync(distUrl)) {
  const isOldHashed = /^webui-[a-f0-9]{12}\.(?:js|css)$/.test(name) && name !== jsName && name !== cssName;
  const isOldUnhashed = name === 'webui.js' || name === 'webui.css';
  if (isOldHashed || isOldUnhashed) {
    unlinkSync(new URL(name, distUrl));
  }
}

console.log(`Built dist/${jsName}, dist/${cssName}, dist/journal.js, dist/journal.css`);
