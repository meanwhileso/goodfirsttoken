// Run with pnpm test:accessibility after pnpm dev and pnpm seed.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// axe's --exit fails on every violation. Show them all and fail only on
// the two highest impacts.
export function report(results) {
  const lines = [];
  let failed = false;
  for (const { url, violations } of results) {
    lines.push(`${url} (violations: ${violations.length})`);
    for (const { impact, id, help, nodes } of violations) {
      lines.push(`  ${impact} ${id}: ${help}`);
      for (const { target } of nodes) lines.push(`    ${target.join(' > ')}`);
      if (impact === 'serious' || impact === 'critical') failed = true;
    }
  }
  return { text: lines.join('\n'), failed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const urls = ['/', '/sample-owner/sample-app', '/maintainers'].map((path) => `http://localhost:5173${path}`);
  // Check the status first. Chrome can load a 404 page and axe will scan it.
  for (const url of urls) {
    const response = await fetch(url, { redirect: 'manual' });
    await response.body?.cancel();
    if (response.status !== 200) throw new Error(`${url} returned ${response.status}. Did you run pnpm seed?`);
  }

  // Use ChromeDriver from PATH to match the installed Chrome.
  const require = createRequire(import.meta.url);
  const pkg = require.resolve('@axe-core/cli/package.json');
  const axe = path.join(path.dirname(pkg), require(pkg).bin.axe);
  const output = execFileSync(process.execPath, [axe, '--stdout', '--chromedriver-path', 'chromedriver', ...urls], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const results = JSON.parse(output);
  for (const url of urls) {
    if (!results.some((page) => page.url === url)) throw new Error(`No axe results for ${url}`);
  }
  const { text, failed } = report(results);
  console.log(text);
  if (failed) process.exitCode = 1;
}
