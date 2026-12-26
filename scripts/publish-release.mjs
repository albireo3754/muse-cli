import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const [pack] = JSON.parse(readFileSync(process.env.RUNNER_TEMP + '/pack.json'));
const { name, version, filename, integrity } = pack;
if (name !== '@albireo3754/muse-cli') throw new Error('Unexpected package name');
const registry = 'https://registry.npmjs.org';
const url = registry + '/' + name + '/' + version;
async function metadata() {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Registry lookup failed: ' + res.status);
  const data = await res.json();
  if (data.dist.integrity !== integrity) throw new Error('Published archive differs from local build');
  return data;
}

if (!await metadata()) {
  execFileSync('npm', ['publish', filename, '--registry', registry, '--access', 'public',
    '--provenance', '--tag', 'latest', '--ignore-scripts'], { stdio: 'inherit' });
}

// A successful publish can precede public availability. Retry reads only.
for (let i = 0; i < 40; i++) {
  await sleep(10000);
  const data = await metadata();
  if (!data) continue;
  const latest = await fetch(registry + '/' + name + '/latest', { signal: AbortSignal.timeout(15000) });
  if (!latest.ok || (await latest.json()).version !== version) continue;
  const tar = new URL(data.dist.tarball);
  if (tar.origin !== registry) throw new Error('Unexpected tarball origin');
  const res = await fetch(tar, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) continue;
  const actual = 'sha512-' + createHash('sha512').update(Buffer.from(await res.arrayBuffer())).digest('base64');
  if (actual !== integrity) throw new Error('Public archive integrity mismatch');
  console.log('Verified public release ' + name + '@' + version);
  process.exit(0);
}
throw new Error('Registry propagation timed out. Rerun Release to resume.');
