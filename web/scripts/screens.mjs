// Снимки экранов сайта на телефоне, ноутбуке и мониторе (Playwright, только для проверки на Mac).
// Запуск: сначала локальный сайт (npm run dev, порт 5174), затем
//   node scripts/screens.mjs [стенд] [папка]
// стенд — страница из web/testing без .html (по умолчанию market-native-harness).
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
const harness = process.argv[2] || 'market-native-harness', dir = process.argv[3] || 'release/screens';
const sizes = [['phone-375', 375, 812, true], ['laptop-1440', 1440, 900], ['monitor-1920', 1920, 1080]];
await mkdir(dir, {recursive: true});
const browser = await chromium.launch();
for (const [name, width, height, mobile] of sizes) {
  const context = await browser.newContext({viewport: {width, height}, deviceScaleFactor: mobile ? 2 : 1, isMobile: !!mobile, hasTouch: !!mobile});
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://localhost:5174/testing/${harness}.html`);
  await page.click('#open');
  const frame = await (await page.waitForSelector('dialog iframe', {timeout: 60000})).contentFrame();
  await frame.waitForSelector('#app > *', {timeout: 90000}).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({path: `${dir}/${harness}-${name}.png`});
  console.log(name, errors.length ? 'ОШИБКИ: ' + errors.join(' | ') : 'без ошибок');
  await context.close();
}
await browser.close();
