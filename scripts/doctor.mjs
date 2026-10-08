#!/usr/bin/env node
// Repo health check. Run before every work session: `pnpm doctor` (or `pnpm doctor --fix`).
// Claude Code runs it automatically on session start (see .claude/settings.json) with --hook.
// Zero dependencies on purpose: it must work even when node_modules is broken.

import { execSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const HOOK = args.has('--hook');
const FIX = args.has('--fix');

const results = [];
const ok = (msg) => results.push(['ok', msg]);
const warn = (msg, hint) => results.push(['warn', msg, hint]);
const fail = (msg, hint) => results.push(['fail', msg, hint]);

function sh(cmd, opts = {}) {
  try {
    return execSync(cmd, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, ...opts })
      .toString()
      .trim();
  } catch {
    return null;
  }
}
const mtime = (p) => (existsSync(join(ROOT, p)) ? statSync(join(ROOT, p)).mtimeMs : 0);

// ---- 1. toolchain ---------------------------------------------------------
const wantNode = Number(readFileSync(join(ROOT, '.nvmrc'), 'utf8').trim());
const nodeMajor = Number(process.versions.node.split('.')[0]);
nodeMajor >= wantNode
  ? ok(`node ${process.versions.node}`)
  : fail(`node ${process.versions.node}, need >= ${wantNode}`, 'install Node from .nvmrc');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const wantPnpm = pkg.packageManager.split('@')[1];
const pnpmV = sh('pnpm --version');
if (!pnpmV)
  fail('pnpm not found', `corepack enable && corepack prepare pnpm@${wantPnpm} --activate`);
else if (pnpmV.split('.')[0] !== wantPnpm.split('.')[0])
  fail(`pnpm ${pnpmV}, need ${wantPnpm}`, `corepack prepare pnpm@${wantPnpm} --activate`);
else ok(`pnpm ${pnpmV}`);

const uvV = sh('uv --version');
uvV
  ? ok(uvV)
  : fail(
      'uv not found on PATH',
      'install: https://docs.astral.sh/uv/ (or `pip install --user uv` and add its Scripts dir to PATH)',
    );

const wantPy = readFileSync(join(ROOT, 'apps/chem-engine/.python-version'), 'utf8').trim();
const pyV = uvV && sh(`uv python find ${wantPy}`, { cwd: join(ROOT, 'apps/chem-engine') });
if (uvV)
  pyV
    ? ok(`python ${wantPy} available`)
    : warn(`python ${wantPy} not found`, `uv python install ${wantPy}`);

// ---- 2. repo structure ----------------------------------------------------
const REQUIRED = [
  'CLAUDE.md',
  'apps/web/package.json',
  'apps/landing/package.json',
  'apps/api/package.json',
  'apps/chem-engine/pyproject.toml',
  'packages/contracts/package.json',
  'infra/docker-compose.yml',
  'docs/git-workflow.md',
  '.claude/settings.json',
  'pnpm-lock.yaml',
  'apps/chem-engine/uv.lock',
];
const missing = REQUIRED.filter((p) => !existsSync(join(ROOT, p)));
missing.length
  ? fail(`missing: ${missing.join(', ')}`, 'structure is broken — check git status / git log')
  : ok('repo structure');

// ---- 3. git ---------------------------------------------------------------
// `branch --show-current` also works before the first commit
const branch = sh('git rev-parse --is-inside-work-tree') && sh('git branch --show-current');
if (!branch) fail('not a git repo (or detached HEAD)');
else {
  if (branch === 'prod' || branch === 'test')
    warn(`on branch '${branch}'`, 'do not develop here: git switch <your personal branch>');
  else ok(`branch ${branch}`);

  const dirty = sh('git status --porcelain');
  if (dirty)
    warn(
      `${dirty.split('\n').length} uncommitted change(s)`,
      'commit or stash before switching tasks',
    );

  const remote = sh('git remote');
  if (!remote) warn('no git remote configured', 'git remote add origin <url>');
  else {
    sh('git fetch --quiet --prune', { timeout: 10000 });
    const up = sh('git rev-parse --abbrev-ref --symbolic-full-name @{u}');
    const base = up ?? (sh('git rev-parse --verify origin/dev') ? 'origin/dev' : null);
    if (base) {
      const [behind, ahead] = (sh(`git rev-list --left-right --count ${base}...HEAD`) ?? '0 0')
        .split(/\s+/)
        .map(Number);
      behind > 0
        ? warn(`${behind} commit(s) behind ${base}`, 'git pull --rebase')
        : ok(`up to date with ${base}${ahead ? ` (${ahead} local commit(s) not pushed)` : ''}`);
    }
    if (branch !== 'dev' && sh('git rev-parse --verify origin/dev')) {
      const behindDev = Number(sh('git rev-list --count HEAD..origin/dev') ?? 0);
      // merge, not rebase: personal branches are pushed, rebasing them would need a force-push
      if (behindDev > 0) warn(`${behindDev} commit(s) behind origin/dev`, 'git merge origin/dev');
    }
  }
}

// ---- 4. installed deps are in sync with lockfiles ---------------------------
const needs = [];
if (
  !existsSync(join(ROOT, 'node_modules')) ||
  mtime('pnpm-lock.yaml') > mtime('node_modules/.modules.yaml')
)
  needs.push(['node deps out of date', 'pnpm install']);
if (uvV && sh('uv sync --check', { cwd: join(ROOT, 'apps/chem-engine') }) === null)
  needs.push(['python deps out of date', 'pnpm --filter @pharma/chem-engine run setup']);
if (!existsSync(join(ROOT, 'packages/contracts/dist/index.js')))
  needs.push(['packages not built', 'pnpm build:packages']);

if (FIX && needs.length) {
  for (const [, cmd] of needs) {
    console.log(`> ${cmd}`);
    execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
  }
  ok('dependencies fixed');
} else if (needs.length) {
  for (const [msg, cmd] of needs) warn(msg, `${cmd}  (or: pnpm doctor --fix)`);
} else ok('dependencies installed');

existsSync(join(ROOT, '.env')) ? ok('.env present') : warn('.env missing', 'cp .env.example .env');

// ---- report ---------------------------------------------------------------
const icon = { ok: '[ok]  ', warn: '[warn]', fail: '[FAIL]' };
const problems = results.filter(([s]) => s !== 'ok');
console.log(`PharmaCraft doctor — ${problems.length ? `${problems.length} issue(s)` : 'all good'}`);
for (const [s, msg, hint] of results) {
  if (HOOK && s === 'ok') continue;
  console.log(`${icon[s]} ${msg}${hint ? `\n        -> ${hint}` : ''}`);
}
if (HOOK && problems.length)
  console.log(
    'Claude: report these issues to the user before starting work and offer to fix them.',
  );

process.exit(!HOOK && results.some(([s]) => s === 'fail') ? 1 : 0);
