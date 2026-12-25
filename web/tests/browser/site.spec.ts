import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('MetaBench dashboard, project navigation, theme, search and accessibility', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1, name: 'MetaBench' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to OpenOptHub' })).toHaveAttribute('href', 'https://openopthub.github.io/');
  const nav = page.getByRole('navigation', { name: 'MetaBench navigation', exact: true });
  await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Leaderboard' })).toHaveAttribute('href', new URL('leaderboard/', page.url()).pathname);
  await expect(page.getByRole('table', { name: 'Published average ranks' })).toContainText('OriginalGWO');
  await expect(page.getByText('Algorithm implementations', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Mean .* by function evaluation/ })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('table', { name: 'Published average ranks' })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.html) }))).toEqual([]);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('searchbox', { name: 'Search pages, datasets, and algorithms' });
  await expect(search).toBeFocused();
  await search.fill('OriginalGWO');
  await expect(page.getByRole('link', { name: /OriginalGWO Algorithm/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeFocused();
  await page.getByLabel('Dataset release').selectOption('pilot-001');
  await expect(page.getByRole('link', { name: 'Open leaderboard', exact: true })).toHaveAttribute('href', /release=pilot-001/);
  await page.getByRole('link', { name: /Build a custom ranking/ }).click();
  await expect(page).toHaveURL(/\/leaderboard\/\?scope=custom$/);
  await expect(page.getByLabel('Ranking method')).toHaveValue('custom');
});

test('legacy links preserve filters and fragments on the canonical workspace path', async ({ page, baseURL }) => {
  const target = new URL('leaderboard/?release=pilot-001#content', baseURL);
  await page.goto('metabench/leaderboard/?release=pilot-001#content');
  await expect(page).toHaveURL(target.href);
  await expect(page.getByLabel('Dataset release')).toHaveValue('pilot-001');
});

test('published ranks, custom subset, function selection and research export', async ({ page }) => {
  await page.goto('leaderboard/');
  await expect(page.getByRole('table', { name: 'Average ranks' })).toContainText('OriginalDE');
  await expect(page.getByText('Published ranking', { exact: true })).toBeVisible();
  await page.getByLabel('Ranking method').selectOption('custom');
  await page.getByText('Select algorithms', { exact: false }).first().click();
  await page.getByRole('checkbox', { name: /^OriginalDE / }).uncheck();
  await expect(page.getByRole('table', { name: 'Average ranks' })).not.toContainText('OriginalDE');
  await expect(page.getByText('2 of 2 selected function blocks included.')).toBeVisible();
  await page.getByLabel('Benchmark function').selectOption('cec2022/d0010/f02/p0030');
  await expect(page.getByRole('table', { name: 'Per-function results' })).toContainText('OriginalPSO');
  await page.getByLabel('Ranking metric').selectOption('median');
  await expect(page.getByRole('columnheader', { name: /Median fitness/ })).toBeVisible();
  await page.getByText('Export', { exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  expect((await download).suggestedFilename()).toBe('pilot-002-leaderboard.csv');
  await page.reload();
  await expect(page.getByLabel('Benchmark function')).toHaveValue('cec2022/d0010/f02/p0030');
  await expect(page.getByRole('table', { name: 'Per-function results' })).not.toContainText('OriginalDE');
});

test('FE charts load lazily and trial distributions require opt-in', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('compare/');
  await expect(page.getByRole('heading', { name: 'FE-based convergence' })).toBeVisible();
  await expect(page.locator('[data-chart] svg')).toBeVisible();
  expect(requests.some(url => url.includes('summary.json') || url.includes('runs.csv.gz'))).toBeFalsy();
  await page.getByLabel('Aggregation').selectOption('median');
  await expect(page.getByRole('img', { name: 'Median fitness by function evaluations' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'SVG', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('pilot-002-convergence.svg');
  const png = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PNG', exact: true }).click();
  expect((await png).suggestedFilename()).toBe('pilot-002-convergence.png');
  await page.getByRole('button', { name: 'Remove OriginalDE' }).click();
  await page.getByRole('button', { name: 'Raw distributions' }).click();
  expect(requests.some(url => url.includes('runs.csv.gz'))).toBeFalsy();
  await page.getByRole('button', { name: 'Load trial archive' }).click();
  await expect(page.getByText(/OriginalGWO n=3.*OriginalPSO n=3/)).toBeVisible();
  await expect(page.locator('[data-chart] svg')).toBeVisible();
});

test('release switching, provenance downloads, and navigable catalogs', async ({ page }) => {
  await page.goto('datasets/');
  await page.getByLabel('Dataset release').selectOption('pilot-001');
  await expect(page.getByRole('heading', { name: 'pilot-001' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'SHA‑256 checksums' })).toHaveAttribute('href', /pilot-001\/SHA256SUMS/);
  await page.getByText('Runtime and manifest provenance', { exact: true }).click();
  await expect(page.getByText('Runtime environments', { exact: false })).toBeVisible();
  await page.goto('algorithms/?release=pilot-002');
  await page.getByRole('searchbox', { name: 'Search implementations' }).fill('DE');
  await page.getByRole('link', { name: 'View implementation' }).click();
  await expect(page.getByRole('region', { name: 'Algorithm details' })).toContainText('model configuration ID', { ignoreCase: true });
  await page.goto('benchmarks/');
  await page.getByRole('link', { name: 'View function' }).nth(1).click();
  await expect(page.getByRole('region', { name: 'Benchmark function details' })).toContainText('Pilot cap');
  await expect(page.getByRole('link', { name: 'Protocol reference' })).toBeVisible();
});

test('small pilot exposes descriptive statistics and suppresses inferential p-values', async ({ page }) => {
  await page.goto('statistics/');
  await expect(page.getByRole('table', { name: 'Average function ranks' })).toContainText('OriginalGWO');
  await expect(page.getByLabel('I can justify independence', { exact: false })).toBeDisabled();
  await expect(page.getByRole('table', { name: 'Omnibus statistics' })).toContainText('N/A');
  await expect(page.getByRole('table', { name: 'Descriptive pairwise comparisons' })).toBeVisible();
});

test('catalog errors remain actionable and retry succeeds', async ({ page }) => {
  let failed = false;
  await page.route('**/data/releases.json', async route => {
    if (!failed) { failed = true; await route.fulfill({ status: 503, body: 'Unavailable' }); }
    else await route.continue();
  });
  await page.goto('leaderboard/');
  await expect(page.getByRole('alert')).toContainText('HTTP 503');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('table', { name: 'Average ranks' })).toBeVisible();
});

test('mobile layout, horizontal table access, refresh and dark-mode accessibility', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('leaderboard/?release=pilot-001');
  await expect(page.getByRole('table', { name: 'Average ranks' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Dataset release')).toHaveValue('pilot-001');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.html) }))).toEqual([]);
  await page.getByLabel('MetaBench menu', { exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Mobile MetaBench navigation' })).toBeVisible();
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'MetaBench', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Published average ranks' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to OpenOptHub' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
