// Installers read main. Keep its published payload still while contributors
// change skill-src/. Only the release PR writes the next payload and versions.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  build, check as checkPublishedFiles, compareVersions, git, MARKETPLACE_FILE,
  parseVersion, PLUGINS_FILE, readPluginSettings, write,
} from './skills.mjs';

const installPaths = ['plugins', 'skills', '.claude-plugin'];
const donor = 'goodfirsttoken';
const admin = 'goodfirsttoken-admin';
const commonTools = ['packages/core/src/tools/shared.ts', 'packages/core/src/tools/spec.ts',
  'packages/core/src/tools/text.ts', 'packages/core/src/refusals.ts'];
const toolPaths = {
  [donor]: ['packages/core/src/tools/donor.ts', 'packages/core/src/tools/maintainer.ts',
    'apps/web/src/mcp/donor.ts', 'apps/web/src/mcp/maintainer.ts', 'apps/web/src/mcp/submit.ts'],
  [admin]: ['packages/core/src/tools/admin.ts', 'apps/web/src/mcp/admin.ts', 'apps/web/src/admin/actions.ts'],
};

function bumped(version, level) {
  const parts = parseVersion(version, 'Published version');
  const index = ['major', 'minor', 'patch'].indexOf(level);
  if (index < 0) throw new Error('Choose patch, minor or major for the release.');
  parts[index]++;
  return parts.map((part, i) => i > index ? 0 : part).join('.');
}

const at = (root, ref, file) => git(root, ['show', `${ref}:${file}`]);
const names = (output) => output.split('\0').filter(Boolean);

async function publishedSettings(root, base) {
  return JSON.parse(await at(root, base, PLUGINS_FILE));
}

// Compare a fresh production build, at the *published* versions, with the
// published tree. This finds changed shared includes, hooks and deletions
// without guessing which source files each installer uses.
async function pending(root, base) {
  if ((await git(root, ['rev-parse', '--is-shallow-repository'])).trim() === 'true') {
    throw new Error('Fetch the full history before preparing or verifying a plugin release.');
  }
  const published = await publishedSettings(root, base);
  const versions = Object.fromEntries(Object.entries(published).map(([name, p]) => [name, p.version]));
  const { files, executables } = await build(root, { versions });
  const before = new Map();
  for (const entry of names(await git(root, ['ls-tree', '-rz', base, '--', ...installPaths]))) {
    const tab = entry.indexOf('\t');
    const [mode, , oid] = entry.slice(0, tab).split(' ');
    before.set(entry.slice(tab + 1), { mode, oid });
  }
  const affected = new Set();
  for (const file of new Set([...files.keys(), ...before.keys()])) {
    const old = before.get(file);
    const next = files.get(file);
    if (old && next !== undefined) {
      const algorithm = old.oid.length === 64 ? 'sha256' : 'sha1';
      const oid = createHash(algorithm).update(`blob ${Buffer.byteLength(next)}\0`).update(next).digest('hex');
      if (oid === old.oid && old.mode === (executables.has(file) ? '100755' : '100644')) continue;
    }
    if (file === MARKETPLACE_FILE) {
      const { plugins: oldEntries, ...oldHeader } = JSON.parse(await at(root, base, file));
      const { plugins: newEntries, ...newHeader } = JSON.parse(next);
      const changedEntries = newEntries.filter((entry) => {
        const previous = oldEntries.find((p) => p.name === entry.name);
        return JSON.stringify(previous) !== JSON.stringify(entry);
      });
      const globalChange = JSON.stringify(oldHeader) !== JSON.stringify(newHeader) || !changedEntries.length;
      for (const entry of globalChange ? newEntries : changedEntries) affected.add(entry.name);
    } else {
      affected.add(file.startsWith('plugins/') ? file.split('/')[1] : donor);
    }
  }

  for (const name of Object.keys(published)) {
    // Looking back to each plugin's last release keeps an admin-only
    // release from consuming a pending donor tool change, and vice versa.
    const manifest = `plugins/${name}/.claude-plugin/plugin.json`;
    const last = (await git(root, ['log', '-1', '--first-parent', '--format=%H', base, '--', manifest])).trim();
    if (!last) throw new Error(`Missing release history for ${name}. Fetch the full history.`);
    const inputs = [...commonTools, ...toolPaths[name], `skill-src/tool-changes/${name}`];
    if (await git(root, ['diff', '--name-only', last, base, '--', ...inputs])) affected.add(name);
  }
  return { versions, affected };
}

export async function prepare(root, base, level) {
  const settings = await readPluginSettings(root);
  const { versions, affected } = await pending(root, base);
  if (affected.size === 0) return [];
  for (const name of Object.keys(settings)) {
    settings[name].version = affected.has(name) ? bumped(versions[name], level) : versions[name];
  }
  // A rerun recomputes from base even if the checkout already contains
  // a previous proposal. One write of the source and all outputs is staged
  // together by the workflow after generation succeeds.
  const nextVersions = Object.fromEntries(Object.entries(settings).map(([name, p]) => [name, p.version]));
  const output = await build(root, { versions: nextVersions });
  await write(root, output);
  await writeFile(path.join(root, PLUGINS_FILE), JSON.stringify(settings, null, 2) + '\n');
  return [...affected].map((name) => `${name} ${nextVersions[name]}`);
}

async function checkContributor(root, base) {
  await build(root);
  const published = await publishedSettings(root, base);
  const settings = await readPluginSettings(root);
  const changed = await git(root, ['diff', '--name-only', base, '--', ...installPaths]);
  const added = await git(root, ['ls-files', '--others', '--exclude-standard', '--', ...installPaths]);
  if (changed || added || Object.keys(settings).some((name) => settings[name].version !== published[name].version)) {
    throw new Error('Edit the plugin sources. The release PR writes installable files and assigns versions.');
  }
}

async function verifyRelease(root, base) {
  const { versions, affected } = await pending(root, base);
  const settings = await readPluginSettings(root);
  for (const [name, version] of Object.entries(versions)) {
    const delta = compareVersions(parseVersion(settings[name].version, name), parseVersion(version, name));
    if (affected.has(name) ? delta <= 0 : delta !== 0) throw new Error(`Unexpected release version for ${name}. Refresh the release PR.`);
  }
  const problems = await checkPublishedFiles(root, { base });
  if (problems.length) throw new Error(problems.join('\n'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, level = 'patch'] = process.argv.slice(2);
  const root = process.cwd();
  try {
    if (command === 'prepare') {
      const releases = await prepare(root, 'HEAD', level);
      console.log(releases.join('\n') || 'No plugin release pending.');
    } else {
      const target = process.env.SKILLS_BASE_REF || 'origin/main';
      const base = (await git(root, ['merge-base', 'HEAD', target])).trim();
      if (command === 'verify') await verifyRelease(root, base);
      else if (command === 'check') await checkContributor(root, base);
      else throw new Error('Use check, prepare or verify.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
