import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export function nextVersion(previous, messages) {
  if (!/^\d+\.\d+\.\d+$/.test(previous)) throw new Error('Expected a stable release tag');
  const [major, minor, patch] = previous.split('.').map(Number);
  if (messages.some(m => /^(?:\w+(?:\([^)]+\))?!:|BREAKING[ -]CHANGE:)/m.test(m))) {
    return `${major + 1}.0.0`;
  }
  if (messages.some(m => /^feat(?:\([^)]+\))?:/m.test(m))) return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function plan(tag, current, messages) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('Missing stable release tag');
  if (!messages.length) return null;
  // A previous attempt may have pushed the version before npm or GitHub finished.
  if (messages[0].split('\n')[0] === `chore(release): v${current}` && tag !== 'v' + current) {
    return current;
  }
  const reserved = messages.findIndex(m => m.split('\n')[0] === `chore(release): v${current}`);
  if (reserved > 0 && current !== tag.slice(1)) return nextVersion(current, messages.slice(0, reserved));
  const version = nextVersion(tag.slice(1), messages);
  if (current !== tag.slice(1) && current !== version) throw new Error('Unexpected package version drift');
  return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = git('describe', '--first-parent', '--tags', '--abbrev=0', '--match', 'v[0-9]*');
  const messages = git('log', '--format=%B%x00', tag + '..HEAD')
    .split('\0').map(s => s.trim()).filter(Boolean);
  const current = JSON.parse(readFileSync('package.json')).version;
  const version = plan(tag, current, messages);
  if (version) console.log(version);
}
