import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

test('local Northflank controller: synthetic Python adapter regressions', () => {
  const result = spawnSync('python3', ['-B', '-m', 'unittest', 'discover', '-s', 'scripts',
    '-p', 'test_northflank_deploy.py', '-v'], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('automatic deploy free allocation check: synthetic Python regressions', () => {
  const result = spawnSync('python3', ['-B', '-m', 'unittest', 'discover', '-s', 'scripts',
    '-p', 'test_free_tier_check.py', '-v'], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('automatic deploy runs the free allocation check before the webhook', () => {
  const workflow = parse(
    readFileSync(new URL('../.github/workflows/auto-deploy.yml', import.meta.url), 'utf8')
  );
  const { steps } = workflow.jobs.deploy;
  const check = steps.findIndex((step) => step.run?.includes('free_tier_check.py'));
  const webhook = steps.findIndex((step) => step.run?.includes('NORTHFLANK_DEPLOY_WEBHOOK'));
  assert.ok(check >= 0 && check < webhook);
  assert.equal(steps[check]['continue-on-error'], undefined);
  assert.equal(steps[check].if, undefined);
  assert.equal(steps[webhook].if, undefined);
});
