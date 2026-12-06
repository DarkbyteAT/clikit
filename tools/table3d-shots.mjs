// Headless checks of the table sketch: open the real page, play scripted steps, take screenshots, report page errors.
// Usage: node tools/table3d-shots.mjs <plan.json> <out folder>
// A plan is a list of runs: { name, width, height, url, steps: [{ wait }, { key }, { click: "text" }, { at: [x, y] },
// { drag: [[x, y], [x, y]] }, { wheel: [x, y, dy] }, { shot: "name" }, { eval: "js" }] }
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || '/Users/ammar/Documents/hearthside-baseline-run/app/node_modules/playwright');
const [planPath, outFolder] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
mkdirSync(outFolder, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files', '--ignore-gpu-blocklist'] });
const report = [];
for (const run of plan) {
  const context = await browser.newContext({ viewport: { width: run.width || 1280, height: run.height || 800 }, deviceScaleFactor: 1, hasTouch: !!run.touch });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (message) => (message.type() === 'error' || message.type() === 'warning') && errors.push(message.type() + ': ' + message.text()));
  const notes = [];
  try {
    await page.goto(run.url);
    for (const step of run.steps) {
      if (step.wait) await page.waitForTimeout(step.wait);
      if (step.key) await page.keyboard.press(step.key);
      if (step.fill) await page.locator(step.fill[0]).fill(step.fill[1]);
      // A click names a button by its whole text; a text starting with "^" is a pattern, for labels that carry a number.
      if (step.click) await (step.within ? page.locator(step.within) : page).getByText(step.click.startsWith('^') ? new RegExp(step.click) : step.click, { exact: !step.click.startsWith('^') }).first().click({ timeout: 4000 }).catch((error) => notes.push('click ' + step.click + ': ' + error.message.split('\n')[0]));
      // Drag a piece by id to a cell, or tap a cell, at the screen places the game reports (Kit.currentGame.debugState).
      const cellAt = (x, y) => page.evaluate(([cellX, cellY]) => Kit.currentGame.debugState().cellScreen(cellX, cellY), [x, y]);
      if (step.dragPiece) {
        const from = await page.evaluate((id) => Kit.currentGame.debugState().pieces.find((piece) => piece.id === id).screen, step.dragPiece);
        const to = await cellAt(...step.toCell);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        for (let index = 1; index <= 16; index++) await page.mouse.move(from.x + ((to.x - from.x) * index) / 16, from.y + ((to.y - from.y) * index) / 16);
        await page.mouse.up();
      }
      if (step.tapCell) {
        const at = await cellAt(...step.tapCell);
        await page.mouse.click(at.x, at.y);
      }
      if (step.at) await page.mouse.click(step.at[0], step.at[1]);
      if (step.drag) {
        await page.mouse.move(...step.drag[0]);
        await page.mouse.down({ button: step.button || 'left' });
        for (let index = 1; index <= 12; index++) await page.mouse.move(step.drag[0][0] + ((step.drag[1][0] - step.drag[0][0]) * index) / 12, step.drag[0][1] + ((step.drag[1][1] - step.drag[0][1]) * index) / 12);
        await page.mouse.up({ button: step.button || 'left' });
      }
      if (step.wheel) {
        await page.mouse.move(step.wheel[0], step.wheel[1]);
        await page.mouse.wheel(0, step.wheel[2]);
      }
      if (step.eval) notes.push('eval: ' + JSON.stringify(await page.evaluate(step.eval)).slice(0, 1500));
      if (step.shot) await page.screenshot({ path: outFolder + '/' + step.shot + '.png' });
    }
  } catch (error) {
    notes.push('run failed: ' + error.message.split('\n')[0]);
  }
  report.push({ name: run.name, errors: [...new Set(errors)].slice(0, 12), notes });
  await context.close();
}
await browser.close();
writeFileSync(outFolder + '/report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
