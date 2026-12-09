import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

test('draft batches survive reload, allow edits and retry the same IDs after an uncertain send', async ({ page, context }) => {
  const attempts: Array<{ jobs: Array<{ id: string; format: string; instructions: string; input: string; status: string; maxTokens: number | '' }> }> = [];
  await context.route('https://script.google.com/macros/s/test/exec?*', route => route.fulfill({
    contentType: 'text/html', body: `<iframe src="https://script.googleusercontent.com/test${new URL(route.request().url()).search.replaceAll('&', '&amp;')}"></iframe>`,
  }));
  await context.route('https://script.googleusercontent.com/test?*', route => route.fulfill({
    contentType: 'text/html', body: `<script>
    const { origin, channel } = Object.fromEntries(new URLSearchParams(location.search));
    addEventListener('message', async ({data}) => {
      const reply = await testBridge(data.request);
      top.postMessage({ type: 'queue-response', channel, id: data.id, ...reply }, origin);
    });
    top.postMessage({ type: 'queue-ready', channel }, origin);
    </script>`,
  }));
  await page.exposeFunction('testBridge', (request: { action: string } & typeof attempts[number]) => {
    const info = { ok: true, recoveryVersion: 1, addJobsVersion: 1, spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/test/edit', ready: 0, upcoming: [] };
    if (request.action === 'ping') return { result: info };
    expect(request.action).toBe('addJobs');
    attempts.push(request);
    return attempts.length === 1 ? { error: 'Reply lost in transit.' } : { result: { ...info, acknowledged: request.jobs.map(j => j.id) } };
  });
  const builder = page.locator('#task-builder');
  const open = () => builder.locator('summary').first().click();
  const connect = async () => {
    await page.locator('#queue-url').fill('https://script.google.com/macros/s/test/exec');
    await page.locator('#queue-key').fill('test');
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(page.locator('#queue-status')).toContainText('Connected');
  };
  await page.goto('./');
  await expect(builder).not.toHaveAttribute('open', '');
  await expect(page.locator('#research-form')).toHaveCount(0);
  await open();
  await page.locator('#task-input').fill('What is a sol?\nHow long is a Martian year?');
  await page.locator('#task-lines').check();
  await page.getByText('Batch and model settings').click();
  await page.locator('#task-runs').fill('2');
  await page.locator('#task-stage').click();
  await expect(page.locator('#task-drafts li')).toHaveCount(4);
  await page.reload(); await open();
  const rows = page.locator('#task-drafts li');
  await expect(rows).toHaveCount(4);
  await rows.first().getByRole('button', { name: 'Edit' }).click();
  await page.locator('#task-type').selectOption('choice');
  await page.locator('#task-instructions').fill('Classify this term.');
  await page.locator('#task-choices').fill('DAY\nYEAR');
  await page.locator('#task-status').selectOption('Queued');
  await page.locator('#task-stage').click();
  await rows.last().getByRole('checkbox').uncheck();
  await connect();
  await page.locator('#task-send').click();
  await expect(page.locator('#task-send')).toHaveText('Retry sending 3');
  await expect(page.locator('#task-feedback')).toContainText('Reply lost');
  await page.reload(); await open(); await connect();
  await page.locator('#task-send').click();
  await expect(page.locator('#task-feedback')).toContainText('3 jobs confirmed');
  await expect(rows).toHaveCount(1);
  expect(attempts[1].jobs).toEqual(attempts[0].jobs);
  expect(new Set(attempts[0].jobs.map(j => j.id)).size).toBe(3);
  expect(attempts[0].jobs[0]).toMatchObject({ format: 'choice:DAY|YEAR', instructions: 'Classify this term.', status: 'Queued' });
  expect(attempts[0].jobs[1]).toMatchObject({ format: 'research-constrained', instructions: 'Research question', input: 'What is a sol?', status: 'Ready', maxTokens: '' });
});

test('local model variations become distinct, unchecked drafts and retain the task configuration', async ({ page }) => {
  // Exercise the builder with deterministic model replies and the browser's real IndexedDB.
  const html = readFileSync('index.html', 'utf8').replace(/<script type="module"[^>]*><\/script>/, '');
  const source = stripTypeScriptTypes(readFileSync('src/task-builder.ts', 'utf8').replace(/^import .*;\n/gm, ''));
  await page.route('**/fixture.html', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('./fixture.html');
  await page.addScriptTag({ type: 'module', content: `
    const element = id => document.getElementById(id);
    ${source}
    const replies = ['How long is a sol?', 'How long is a sol?', 'What is an aphelion?'];
    installTaskBuilder({ connection: () => ({ destination: '', canAddJobs: false }), canSuggest: () => true,
      suggest: run => run(async () => replies.shift()), addJobs: () => { throw Error('Unexpected submission'); } });
  ` });
  await page.locator('#task-builder > summary').click();
  await page.locator('#task-input').fill('How long is a Martian year?');
  await page.locator('#task-status').selectOption('Queued');
  await page.locator('#task-variation-options summary').click();
  await page.locator('#task-variation-count').fill('3');
  await page.locator('#task-suggest').click();
  await expect(page.locator('#task-feedback')).toHaveText(/2 suggested drafts/);
  await expect(page.locator('#task-drafts li')).toHaveCount(2);
  await expect(page.locator('#task-drafts input:checked')).toHaveCount(0);
  await expect(page.locator('#task-drafts li').first()).toContainText('Queued');
  await expect(page.locator('#task-send')).toBeDisabled();
});
