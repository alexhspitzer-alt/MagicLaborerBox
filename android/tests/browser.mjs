import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
const mock = spawn('java',['-cp','android/build/tests','com.magicbox.capture.BridgeTest','fixture']);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args:['--no-sandbox'] });
try {
  const code = (await once(mock.stdout,'data'))[0].toString().trim();
  const origin = 'https://alexhspitzer-alt.github.io';
  const ctx = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await ctx.grantPermissions(['local-network-access'], { origin });
  const page = await ctx.newPage();
  await page.route(origin+'/**', route => {
    const p = new URL(route.request().url()).pathname.slice('/MagicLaborerBox/'.length);
    return route.fulfill({path:path.join('dist',p || 'index.html')});
  });
  page.on('pageerror',e=>console.error(e.message));
  page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,200))});
  await page.goto(origin+'/MagicLaborerBox/#phone-sessions');
  await page.locator('#phone-pin').fill(code==='00000000'?'11111111':'00000000');
  await page.locator('#phone-read').click();
  await expect(page.locator('#phone-status')).toContainText('rejected');
  await page.locator('#phone-pin').fill(code);
  await page.locator('#phone-read').click();
  await expect(page.locator('#phone-rows')).toContainText('2 reminders');
  await expect(page.locator('#phone-pin')).toHaveValue('');
  await expect(page.locator('#phone-rows')).toContainText('7 phrases');
  await expect(page.locator('.phone-transcript')).toContainText('TEST — café <b>plain</b>');
  await expect(page.locator('.phone-transcript b')).toHaveCount(0);
  const file = page.waitForEvent('download');
  await page.getByText('Download transcript (.txt)').click();
  const {readFile} = await import('node:fs/promises');
  expect(await readFile(await (await file).path(), 'utf8')).toBe('00:12  TEST — café <b>plain</b>');
  await page.locator('#phone-sessions').screenshot({path:'android/build/panel.png'});
  await page.locator('#phone-clear').click();
  await expect(page.locator('#phone-rows')).toBeEmpty();
  console.log('Browser read, error and clear passed');
} finally { mock.kill(); await browser.close(); }
