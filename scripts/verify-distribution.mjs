import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

const extension = 'dist/extension';
const viewer = 'dist/viewer';
const metadata = JSON.parse(await readFile('package.json', 'utf8'));
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
assert.equal(manifest.version, metadata.version);
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, ['offscreen']);
assert.match(manifest.content_security_policy.extension_pages, /script-src 'self'/);
for (const name of ['offscreen.html', manifest.background.service_worker, manifest.action.default_popup]) {
  assert.ok((await stat(join(extension, name))).isFile(), name);
}
for (const [size, path] of Object.entries(manifest.icons)) {
  const png = await readFile(join(extension, path));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), Number(size));
  assert.equal(png.readUInt32BE(20), Number(size));
  assert.equal(manifest.action.default_icon[size], path);
}

async function verify(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    assert.doesNotMatch(entry.name, /^(?:\.|node_modules$|tests?$)/i);
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { await verify(path); continue; }
    assert.ok(['.html', '.js', '.css', '.svg', '.png', '.json'].includes(extname(path)), path);
    if (extname(path) === '.png') continue;
    const text = await readFile(path, 'utf8');
    assert.doesNotMatch(text, /sb_secret_[a-z0-9_-]{15,}/i, 'Secret key in distribution file ' + path);
    for (const token of text.matchAll(/eyJ[a-zA-Z0-9_-]+\.(eyJ[a-zA-Z0-9_-]+)\.[a-zA-Z0-9_-]+/g)) {
      let role;
      try { role = JSON.parse(Buffer.from(token[1], 'base64url').toString()).role; } catch {}
      assert.notEqual(role, 'service_role', 'Privileged JWT in distribution file ' + path);
    }
  }
}

await verify(extension);
await verify(viewer);
assert.ok((await stat(join(viewer, 'index.html'))).isFile());
const { headers } = JSON.parse(await readFile('vercel.json', 'utf8'));
const values = Object.fromEntries(headers.flatMap(rule => rule.headers.map(header => [header.key, header.value])));
assert.equal(values['Referrer-Policy'], 'no-referrer');
assert.match(values['X-Robots-Tag'], /noindex/);
assert.match(values['Content-Security-Policy'], /frame-ancestors 'none'/);
console.log('Verified MV3 entry points, assets, public-site headers and distribution contents.');
