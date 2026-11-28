import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFNumber,
  PDFHexString,
  StandardFonts,
  rgb,
  drawObject,
  pushGraphicsState,
  popGraphicsState,
  scale,
} from 'pdf-lib';

async function fixture(name: string, width: number, form = false) {
  const document = await PDFDocument.create();
  const page = document.addPage([width, 400]);
  page.drawRectangle({
    x: 0,
    y: 0,
    width,
    height: 400,
    color: width === 300 ? rgb(1, 0, 0) : rgb(0, 0, 1),
  });
  page.drawText(name, {
    x: 30,
    y: 150,
    size: 20,
    font: await document.embedFont(StandardFonts.Helvetica),
  });
  if (form) document.getForm().createTextField('test').addToPage(page);
  return {
    name: `${name}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.from(await document.save()),
  };
}

test('merges reordered PDFs locally, previews actual output, and exports verified pages', async ({
  page,
  context,
}, testInfo) => {
  const requests: { url: string; method: string; body: string | null }[] = [];
  context.on('request', (request) =>
    requests.push({
      url: request.url(),
      method: request.method(),
      body: request.postData(),
    }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
  await page
    .getByLabel('Choose PDFs')
    .setInputFiles([
      await fixture('private-marker-red', 300),
      await fixture('private-marker-blue', 350),
    ]);
  await expect(
    page.getByRole('button', { name: 'Merge PDFs', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Move document 2 earlier' }).click();
  await page.getByRole('button', { name: 'Merge PDFs', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'PDF page 1 preview' }),
  ).toHaveAttribute('width', '525');
  await expect(
    page.getByRole('img', { name: 'PDF page 1 preview' }),
  ).toHaveAttribute('height', '600');
  await expect(
    page.getByText('Preview ready. Review each page before saving.'),
  ).toBeVisible();
  const pixel = await page
    .getByRole('img', { name: 'PDF page 1 preview' })
    .evaluate((canvas: HTMLCanvasElement) => [
      ...canvas.getContext('2d')!.getImageData(5, 5, 1, 1).data,
    ]);
  expect(pixel).toEqual([0, 0, 255, 255]);
  const textPixels = await page
    .getByRole('img', { name: 'PDF page 1 preview' })
    .evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas
        .getContext('2d')!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let index = 0; index < data.length; index += 4) {
        if (data[index] < 20 && data[index + 1] < 20 && data[index + 2] < 20)
          count++;
      }
      return count;
    });
  expect(textPixels).toBeGreaterThan(100);
  await page.screenshot({
    path: testInfo.outputPath('pdf-merge.png'),
    fullPage: true,
  });
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('merged-locafold.pdf');
  const output = await PDFDocument.load(
    await readFile((await download.path())!),
  );
  expect(output.getPages().map((pdfPage) => pdfPage.getWidth())).toEqual([
    350, 300,
  ]);
  expect(
    output.getPage(0).node.Resources()?.lookup(PDFName.of('Font')),
  ).toBeDefined();
  await page.getByLabel('Output page', { exact: true }).selectOption('1');
  await expect(
    page.getByText('Preview ready. Review each page before saving.'),
  ).toBeVisible();
  expect(
    await page
      .getByRole('img', { name: 'PDF page 2 preview' })
      .evaluate((canvas: HTMLCanvasElement) => [
        ...canvas.getContext('2d')!.getImageData(5, 5, 1, 1).data,
      ]),
  ).toEqual([255, 0, 0, 255]);
  await page.getByRole('button', { name: 'Move document 1 later' }).click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0);
  for (const request of requests.filter(({ url }) => /^https?:/.test(url))) {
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

test('requires consent for existing form appearances and rejects disguised PDF input, then recovers', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
  await page
    .getByLabel('Choose PDFs')
    .setInputFiles([
      await fixture('plain', 300),
      await fixture('form', 350, true),
    ]);
  await expect(
    page.getByLabel('PDF feature changes', { exact: true }),
  ).toContainText('Form fields will become read-only');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Merge PDFs', exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel('I understand and accept these PDF feature changes.')
    .check();
  await page.getByRole('button', { name: 'Merge PDFs', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByLabel('Choose PDFs').setInputFiles({
    name: 'pretend.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('not a pdf'),
  });
  await expect(page.getByRole('alert')).toContainText('not a PDF');
  await page
    .getByLabel('Choose PDFs')
    .setInputFiles([await fixture('one', 300), await fixture('two', 350)]);
  await expect(
    page.getByRole('button', { name: 'Merge PDFs', exact: true }),
  ).toBeEnabled();
});

test('merges offline after reload and caches only application assets', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready offline' }),
  ).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
  await page
    .getByLabel('Choose PDFs')
    .setInputFiles([
      await fixture('private-marker-one', 300),
      await fixture('private-marker-two', 350),
    ]);
  await expect(
    page.getByRole('button', { name: 'Merge PDFs', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Merge PDFs', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
  const urls = await page.evaluate(async () =>
    (
      await Promise.all(
        (await caches.keys()).map(async (key) =>
          (await (await caches.open(key)).keys()).map((request) => request.url),
        ),
      )
    ).flat(),
  );
  expect(urls.some((url) => url.endsWith('.pfb'))).toBe(true);
  expect(
    urls.every(
      (url) => !url.includes('blob:') && !url.includes('private-marker'),
    ),
  ).toBe(true);
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('img', { name: /PDF page/ })).toHaveCount(0);
});

test('cancels inspection without stale documents and supports page ordering on small screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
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
  const files = [await fixture('one', 300), await fixture('two', 350)];
  await page.getByLabel('Choose PDFs').setInputFiles(files);
  await expect(
    page.getByRole('status').filter({ hasText: 'Cancelled.' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Merge PDFs', exact: true }),
  ).toHaveCount(0);
  await page.getByLabel('Choose PDFs').setInputFiles(files);
  await page.getByText('Page order (2 pages)', { exact: true }).click();
  await page.getByRole('button', { name: 'Move page 2 earlier' }).click();
  await expect(page.locator('.pdf-pages li').first()).toContainText('two.pdf');
  await page.getByRole('button', { name: 'Merge PDFs', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test('preserves a scanned image and renders it under the configured production CSP', async ({
  browser,
}) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const headers = await readFile('apps/web/public/_headers', 'utf8');
  const csp = headers.match(/Content-Security-Policy: (.+)/)![1];
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/content.?security.?policy/i.test(message.text()))
      violations.push(message.text());
  });
  await page.route(/^https?:/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'Content-Security-Policy': csp },
    });
  });
  try {
    await page.goto('/');
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 60;
      canvas.height = 80;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#00ff00';
      ctx.fillRect(0, 0, 60, 80);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const scan = await PDFDocument.create();
    const image = await scan.embedPng(Buffer.from(png, 'base64'));
    scan
      .addPage([300, 400])
      .drawImage(image, { x: 0, y: 0, width: 300, height: 400 });
    await page.getByRole('button', { name: 'PDF Toolkit' }).click();
    await page.getByLabel('Choose PDFs').setInputFiles([
      {
        name: 'synthetic-scan.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from(await scan.save()),
      },
      await fixture('text', 350),
    ]);
    await expect(
      page.getByRole('button', { name: 'Merge PDFs', exact: true }),
    ).toBeEnabled();
    await page.getByRole('button', { name: 'Merge PDFs', exact: true }).click();
    await expect(
      page.getByRole('link', { name: 'Download PDF' }),
    ).toBeVisible();
    await expect(
      page.getByText('Preview ready. Review each page before saving.'),
    ).toBeVisible();
    expect(
      await page
        .getByRole('img', { name: 'PDF page 1 preview' })
        .evaluate((canvas: HTMLCanvasElement) => [
          ...canvas.getContext('2d')!.getImageData(20, 20, 1, 1).data,
        ]),
    ).toEqual([0, 255, 0, 255]);
    await page.getByLabel('Output page', { exact: true }).selectOption('1');
    await expect(
      page.getByText('Preview ready. Review each page before saving.'),
    ).toBeVisible();
    expect(violations).toEqual([]);
  } finally {
    await context.close();
  }
});

async function scannedFixture(large = false, features = false) {
  const document = await PDFDocument.create();
  const page = document.addPage([300, 400]);
  const width = large ? 6000 : 1;
  const height = large ? 4001 : 1;
  const image = document.context.flateStream(
    new Uint8Array(width * height).fill(128),
    {
      Type: 'XObject',
      Subtype: 'Image',
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
      Width: document.context.register(PDFNumber.of(width)),
      Height: document.context.register(PDFNumber.of(height)),
    },
  );
  const key = page.node.newXObject('Scan', document.context.register(image));
  page.pushOperators(
    pushGraphicsState(),
    scale(300, 400),
    drawObject(key),
    popGraphicsState(),
  );
  document.catalog.set(PDFName.of('Lang'), document.context.obj('en-US'));
  document.catalog.set(
    PDFName.of('AcroForm'),
    document.context.obj({ Fields: [] }),
  );
  // Old scanner/template objects are not live features of this document.
  document.context.register(
    document.context.obj({
      Type: 'Sig',
      ByteRange: [0, 1, 2, 3],
      Contents: PDFHexString.of('0102'),
      FT: 'Sig',
      A: {},
      Annots: [{}],
      StructTreeRoot: {},
    }),
  );
  if (features) {
    document.catalog.set(
      PDFName.of('StructTreeRoot'),
      document.context.obj({ Type: 'StructTreeRoot', K: [] }),
    );
    document.catalog.set(
      PDFName.of('Perms'),
      document.context.obj({
        DocMDP: document.context.register(
          document.context.obj({
            Type: 'Sig',
            ByteRange: [0, 1, 2, 3],
            Contents: PDFHexString.of('0102'),
          }),
        ),
      }),
    );
    const field = document.getForm().createTextField('saved');
    field.addToPage(page, { x: 20, y: 20, width: 100, height: 20 });
    field.setText('SAVED');
    page.node.set(
      PDFName.of('AA'),
      document.context.obj({ O: { S: 'JavaScript', JS: 'do not execute' } }),
    );
  }
  return {
    name: 'private-marker-scan.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await document.save()),
  };
}

function imageBytes(document: PDFDocument) {
  return document.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) =>
      object instanceof PDFRawStream &&
      object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')
        ? [Buffer.from(object.getContents()).toString('base64')]
        : [],
    );
}

test('merges scanned PDFs with real document features as original PDF pages after consent, offline', async ({
  page,
  context,
}, testInfo) => {
  await page.goto('/');
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready offline' }),
  ).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
  const scan = await scannedFixture(false, true);
  await page
    .getByLabel('Choose PDFs')
    .setInputFiles([scan, await fixture('second', 350)]);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const merge = page.getByRole('button', { name: 'Merge PDFs', exact: true });
  await expect(merge).toBeDisabled();
  await expect(
    page.getByLabel('PDF feature changes', { exact: true }),
  ).toContainText('digital signatures will not remain valid');
  await page
    .getByLabel('I understand and accept these PDF feature changes.')
    .check();
  await merge.click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
  await expect(
    page.getByText('Preview ready. Review each page before saving.'),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('scanned-pdf-merge.png'),
    fullPage: true,
  });
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  const output = await PDFDocument.load(
    await readFile((await (await pending).path())!),
  );
  expect(output.getPageCount()).toBe(2);
  expect(imageBytes(output)).toEqual(
    imageBytes(await PDFDocument.load(scan.buffer)),
  );
  expect(output.getForm().getFields()).toHaveLength(0);
  expect(output.catalog.has(PDFName.of('StructTreeRoot'))).toBe(false);
  expect(output.getPage(0).node.has(PDFName.of('AA'))).toBe(false);
  // Selecting different input files must revoke the previous acknowledgement.
  await page.getByLabel('Choose PDFs').setInputFiles([scan, scan]);
  await expect(
    page.getByLabel('I understand and accept these PDF feature changes.'),
  ).not.toBeChecked();
  await expect(merge).toBeDisabled();
});

test('merges scans above the preview image limit without re-encoding or blocking the PDF download', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
  const scan = await scannedFixture(true);
  await page
    .getByLabel('Choose PDFs')
    .setInputFiles([scan, await fixture('second', 350)]);
  await expect(
    page.getByText(/Some images exceed the preview's 24-megapixel limit/),
  ).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const merge = page.getByRole('button', { name: 'Merge PDFs', exact: true });
  await expect(merge).toBeEnabled();
  await merge.click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  const output = await PDFDocument.load(
    await readFile((await (await pending).path())!),
  );
  expect(output.getPageCount()).toBe(2);
  expect(imageBytes(output)).toEqual(
    imageBytes(await PDFDocument.load(scan.buffer)),
  );
});
