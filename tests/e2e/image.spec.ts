import { expect, test, type Page } from '@playwright/test';

async function fixture(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 60, 80);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(60, 0, 60, 80);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return {
    name: 'private-marker-fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  };
}

test('converts on device, exports exact dimensions, and makes no document requests', async ({
  page,
  context,
}) => {
  const requests: { url: string; method: string; body: string | null }[] = [];
  context.on('request', (request) =>
    requests.push({
      url: request.url(),
      method: request.method(),
      body: request.postData(),
    }),
  );
  await page.goto('/');
  await page.getByLabel('Choose image').setInputFiles(await fixture(page));
  await expect(
    page.getByRole('heading', { name: 'private-marker-fixture.png' }),
  ).toBeVisible();
  await page.getByLabel('Output format').selectOption('image/jpeg');
  await page.getByLabel('Lock dimension ratio').uncheck();
  await page.getByLabel('Width (px)', { exact: true }).fill('630');
  await page.getByLabel('Height (px)', { exact: true }).fill('810');
  await page.getByLabel('Maximum file size').fill('1000');
  await page.getByRole('button', { name: 'Process image' }).click();
  await expect(
    page.getByRole('heading', { name: 'Under your target.' }),
  ).toBeVisible();
  const link = page.getByRole('link', { name: 'Download JPG' });
  const details = await link.evaluate(async (element: HTMLAnchorElement) => {
    const response = await fetch(element.href);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    const result = {
      bytes: blob.size,
      width: bitmap.width,
      height: bitmap.height,
      mime: blob.type,
    };
    bitmap.close();
    return result;
  });
  expect(details).toMatchObject({
    width: 630,
    height: 810,
    mime: 'image/jpeg',
  });
  expect(details.bytes).toBeLessThan(1_000_000);
  const downloaded = page.waitForEvent('download');
  await link.click();
  expect((await downloaded).suggestedFilename()).toBe(
    'private-marker-fixture-locafold.jpg',
  );
  const httpRequests = requests.filter(({ url }) => /^https?:/.test(url));
  for (const request of httpRequests) {
    expect(request.method).toBe('GET');
    expect(request.body).toBeNull();
    const url = new URL(request.url);
    expect(url.origin).toBe('http://127.0.0.1:4173');
    expect(
      url.pathname === '/' ||
        /^\/(assets\/[^/]+|index\.html|sw\.js|manifest\.webmanifest|icon\.svg|pdf-third-party-notices\.txt)$/.test(
          url.pathname,
        ),
    ).toBeTruthy();
    expect(request.url).not.toContain('private-marker');
  }
});

test('reports infeasible targets and invalidates stale results on changes', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Choose image').setInputFiles(await fixture(page));
  await page.getByLabel('Maximum file size').fill('0.001');
  await page.getByRole('button', { name: 'Process image' }).click();
  await expect(
    page.getByRole('heading', { name: 'Target not met.', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Rotation', exact: true })
    .selectOption('90');
  await expect(page.getByRole('link', { name: 'Download PNG' })).toHaveCount(0);
});

test('rejects content disguised as an image', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Choose image').setInputFiles({
    name: 'pretend.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('not an image'),
  });
  await expect(page.getByRole('alert')).toContainText(
    'Choose a JPEG, PNG or WebP',
  );
});

test('crops the selected source region and preserves its pixels in PNG', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Choose image').setInputFiles(await fixture(page));
  await page.getByLabel('Lock dimension ratio').uncheck();
  await page.getByLabel('Width (px)', { exact: true }).fill('60');
  await page.getByLabel('Height (px)', { exact: true }).fill('80');
  await page.getByText('Crop by percentages', { exact: true }).click();
  await page.getByLabel('Crop width (%)', { exact: true }).fill('50');
  await page.getByRole('button', { name: 'Process image' }).click();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  const pixel = await page
    .getByAltText('Processed output')
    .evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 60;
      canvas.height = 80;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(30, 40, 1, 1).data];
    });
  expect(pixel).toEqual([255, 0, 0, 255]);
});

test('runs after reload without a network connection and caches no user files', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready offline' }),
  ).toBeVisible();
  const image = await fixture(page);
  await context.setOffline(true);
  await page.reload();
  await page.getByLabel('Choose image').setInputFiles(image);
  await page.getByRole('button', { name: 'Process image' }).click();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  const urls = await page.evaluate(async () => {
    const keys = await caches.keys();
    return (
      await Promise.all(
        keys.map(async (key) =>
          (await (await caches.open(key)).keys()).map((request) => request.url),
        ),
      )
    ).flat();
  });
  expect(urls.length).toBeGreaterThan(3);
  expect(
    urls.every(
      (url) => !url.includes('blob:') && !url.includes('private-marker'),
    ),
  ).toBeTruthy();
});

test('cancels a worker job and remains usable on a phone-sized viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Choose image').setInputFiles(await fixture(page));
  await page.getByLabel('Maximum file size').fill('0.001');
  // Cancel as soon as the control is mounted, before a tiny fixture can finish encoding.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const cancel = [...document.querySelectorAll('button')].find(
        (button) => button.textContent === 'Cancel',
      );
      if (cancel) {
        observer.disconnect();
        cancel.click();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: 'Process image' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Cancelled.' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Process image' }),
  ).toBeEnabled();
  await page.getByLabel('Maximum file size').fill('');
  await page.getByRole('button', { name: 'Process image' }).click();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByLabel('Choose image')).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});

test('keeps transparent PNG pixels and uses the selected JPEG background', async ({
  page,
}) => {
  await page.goto('/');
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 10;
    canvas.height = 10;
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Choose image').setInputFiles({
    name: 'transparent.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  });
  await page.getByRole('button', { name: 'Process image' }).click();
  const alpha = await page
    .getByAltText('Processed output')
    .evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 10;
      canvas.height = 10;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(5, 5, 1, 1).data[3];
    });
  expect(alpha).toBe(0);
  await page.getByLabel('Output format').selectOption('image/jpeg');
  await page.getByLabel('JPEG background / padding').fill('#00ff00');
  await page.getByRole('button', { name: 'Process image' }).click();
  const pixel = await page
    .getByAltText('Processed output')
    .evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 10;
      canvas.height = 10;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(5, 5, 1, 1).data];
    });
  expect(pixel[1]).toBeGreaterThan(250);
  expect(pixel[0]).toBeLessThan(5);
  expect(pixel[2]).toBeLessThan(5);
  expect(pixel[3]).toBe(255);
});
