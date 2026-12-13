// Checkpoint compact metadata and any materialized archives together.
// The Actions workflow serializes writers across both operating systems.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    stdio: 'ignore',
    timeout: 30000,
  });
}

export function checkpointState(stateDir, family, message = 'Checkpoint tracker delivery state') {
  if (process.env.DISABLE_STATE_CHECKPOINT === 'true') {
    return { skipped: true, reason: 'disabled' };
  }
  if (process.env.GITHUB_ACTIONS !== 'true') {
    return { skipped: true, reason: 'not CI' };
  }
  if (!stateDir || !fs.existsSync(path.join(stateDir, '.git'))) {
    return { skipped: true, reason: 'state is not a git worktree' };
  }

  try {
    git(['config', 'user.name', 'early-signal-tracker-bot'], stateDir);
    git(['config', 'user.email', 'actions@github.com'], stateDir);
    const files = fs.readdirSync(stateDir).filter(name => /^[a-z0-9_-]+\.json(?:\.gz)?$/i.test(name));
    if (files.length) git(['add', '--', ...files], stateDir);

    try {
      git(['diff', '--cached', '--quiet'], stateDir);
      return { skipped: true, reason: 'no changes' };
    } catch {
      // There are staged changes.
    }

    git(['commit', '-m', `${message} [skip ci]`, '--no-verify'], stateDir);

    const targetBranch = process.env.STATE_BRANCH || 'state/all';

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        git(['push', 'origin', `HEAD:refs/heads/${targetBranch}`], stateDir);
        return { committed: true, pushed: true, attempt };
      } catch {
        if (attempt === 3) throw new Error('State push failed after three attempts');
        git(['pull', '--rebase', 'origin', targetBranch], stateDir);
      }
    }
  } catch (err) {
    throw new Error(`State checkpoint failed: ${err.message}`, { cause: err });
  }
}
