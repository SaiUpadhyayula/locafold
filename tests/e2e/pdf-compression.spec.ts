import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  PDFArray,
  PDFDict,
  PDFString,
  PDFHexString,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  StandardFonts,
  degrees,
  drawObject,
  scale,
  pushGraphicsState,
  popGraphicsState,
} from 'pdf-lib';

async function jpegFixture(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    const context = canvas.getContext('2d')!;
    const pixels = context.createImageData(900, 1200);
    let state = 12345;
    for (let index = 0; index < pixels.data.length; index += 4) {
      for (let channel = 0; channel < 3; channel++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        pixels.data[index + channel] = state >>> 24;
      }
      pixels.data[index + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/jpeg', 1).split(',')[1];
  });
  const pdf = await PDFDocument.create();
  const jpeg = Buffer.from(data, 'base64');
  // A TIFF EXIF orientation tag must not rotate PDF image samples on decode.
  const exif = Buffer.from([
    255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0, 1, 0,
    18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
  ]);
  const image = await pdf.embedJpg(
    Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]),
  );
  const pdfPage = pdf.addPage([612, 792]);
  pdfPage.setCropBox(10, 20, 580, 740);
  pdfPage.setRotation(degrees(90));
  pdfPage.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  pdfPage.drawText('Selectable text stays selectable', {
    x: 50,
    y: 500,
    font: await pdf.embedFont(StandardFonts.Helvetica),
  });
  const field = pdf.getForm().createTextField('private-marker-field');
  field.addToPage(pdfPage);
  field.setText('Preserved form value');
  pdfPage.node.addAnnot(
    pdf.context.register(
      pdf.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [0, 0, 20, 20],
        A: {
          S: 'URI',
          URI: PDFString.of('https://example.com/private-marker'),
        },
      }),
    ),
  );
  pdf.catalog.set(
    PDFName.of('StructTreeRoot'),
    pdf.context.obj({ Type: 'StructTreeRoot', K: [] }),
  );
  pdf.addJavaScript(
    'private-marker-script',
    'fetch("https://example.com/private-marker-never-execute")',
  );
  return {
    name: 'private-marker-scan.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await pdf.save({ useObjectStreams: false })),
  };
}

function images(pdf: PDFDocument) {
  return pdf.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) =>
      object instanceof PDFRawStream &&
      object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')
        ? [object]
        : [],
    );
}

async function openCompressor(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
  await page.getByRole('tab', { name: 'Compress PDF', exact: true }).click();
}

async function downloadPdf(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download compressed PDF' }).click();
  return PDFDocument.load(await readFile((await (await pending).path())!));
}

test('compresses embedded JPEG scans to a measured target while preserving PDF text, forms, links and geometry privately', async ({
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
  await openCompressor(page);
  const input = await jpegFixture(page);
  expect(input.buffer.length).toBeGreaterThan(1_000_000);
  await page.getByLabel('Choose PDF to compress').setInputFiles(input);
  await page.getByRole('button', { name: '1 MB', exact: true }).click();
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Under your target.' }),
  ).toBeVisible();
  await expect(page.getByLabel('PDF compression result')).toContainText(
    '1 embedded image recompressed',
  );
  await expect(
    page.getByText('Preview ready. Review each page before saving.'),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('pdf-compression.png'),
    fullPage: true,
  });
  const output = await downloadPdf(page);
  const source = await PDFDocument.load(input.buffer);
  expect(output.getPageCount()).toBe(1);
  expect(output.getPage(0).getCropBox()).toEqual(
    source.getPage(0).getCropBox(),
  );
  expect(output.getPage(0).getMediaBox()).toEqual(
    source.getPage(0).getMediaBox(),
  );
  expect(output.getPage(0).getRotation()).toEqual(
    source.getPage(0).getRotation(),
  );
  expect(output.getForm().getTextField('private-marker-field').getText()).toBe(
    'Preserved form value',
  );
  expect(output.catalog.has(PDFName.of('StructTreeRoot'))).toBe(true);
  expect(output.getPage(0).node.Annots()!.size()).toBe(
    source.getPage(0).node.Annots()!.size(),
  );
  const links = output
    .getPage(0)
    .node.Annots()!
    .asArray()
    .map((reference) => output.context.lookup(reference, PDFDict))
    .filter(
      (annotation) =>
        annotation.get(PDFName.of('Subtype')) === PDFName.of('Link'),
    );
  expect(
    links[0]
      .lookup(PDFName.of('A'), PDFDict)
      .lookup(PDFName.of('URI'), PDFString)
      .decodeText(),
  ).toBe('https://example.com/private-marker');
  const sourceContents = source.getPage(0).node.Contents() as PDFArray;
  const outputContents = output.getPage(0).node.Contents() as PDFArray;
  sourceContents
    .asArray()
    .forEach((reference, index) =>
      expect(
        (
          output.context.lookup(outputContents.get(index)) as PDFRawStream
        ).getContents(),
      ).toEqual(
        (source.context.lookup(reference) as PDFRawStream).getContents(),
      ),
    );
  const encoded = images(output)[0];
  const decoded = await page.evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }),
      );
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    },
    [...encoded.getContents()],
  );
  expect(decoded).toEqual({ width: 900, height: 1200 });
  const bytes = await page
    .getByRole('link', { name: 'Download compressed PDF' })
    .evaluate(
      async (link: HTMLAnchorElement) =>
        (await (await fetch(link.href)).blob()).size,
    );
  expect(bytes).toBeLessThan(1_000_000);
  expect(bytes).toBeLessThan(input.buffer.length);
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
    ).toBe(true);
    expect(request.url).not.toContain('private-marker');
  }
  await page.getByLabel('Compression level').selectOption('high');
  await expect(
    page.getByRole('link', { name: 'Download compressed PDF' }),
  ).toHaveCount(0);
});

test('reports infeasible targets, downscales only with permission, and compresses offline', async ({
  page,
  context,
}) => {
  await openCompressor(page);
  const input = await jpegFixture(page);
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready offline' }),
  ).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'PDF Toolkit' }).click();
  await page.getByRole('tab', { name: 'Compress PDF', exact: true }).click();
  await page.getByLabel('Choose PDF to compress').setInputFiles(input);
  await page.getByLabel('Maximum PDF size (KB)').fill('0.001');
  await page.getByLabel('Compression level').selectOption('small');
  await page.getByLabel('Allow smaller embedded image dimensions').check();
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Target not met.' }),
  ).toBeVisible();
  const output = await downloadPdf(page);
  const image = images(output)[0];
  expect(image.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber()).toBe(
    450,
  );
  expect(image.dict.lookup(PDFName.of('Height'), PDFNumber).asNumber()).toBe(
    600,
  );
  expect(output.getPage(0).getMediaBox()).toEqual(
    (await PDFDocument.load(input.buffer)).getPage(0).getMediaBox(),
  );
  const cached = await page.evaluate(async () =>
    (
      await Promise.all(
        (await caches.keys()).map(async (key) =>
          (await (await caches.open(key)).keys()).map((request) => request.url),
        ),
      )
    ).flat(),
  );
  expect(
    cached.every(
      (url) => !url.includes('blob:') && !url.includes('private-marker'),
    ),
  ).toBe(true);
});

test('recompresses Flate scan pixels with PNG predictors without changing their colors', async ({
  page,
}) => {
  await openCompressor(page);
  const pdf = await PDFDocument.create();
  const width = 256;
  const height = 192;
  const raw = new Uint8Array(width * height * 3);
  let seed = 12345;
  for (let index = 0; index < width * height; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    raw[index * 3] = (index % width < 128 ? 230 : 20) + (seed >>> 28);
    raw[index * 3 + 1] = 20 + (seed >>> 28);
    raw[index * 3 + 2] = (index % width < 128 ? 20 : 230) + (seed >>> 28);
  }
  const rows = new Uint8Array((width * 3 + 1) * height);
  for (let row = 0; row < height; row++) {
    rows[row * (width * 3 + 1)] = 2;
    for (let column = 0; column < width * 3; column++)
      rows[row * (width * 3 + 1) + column + 1] =
        raw[row * width * 3 + column] -
        (row ? raw[(row - 1) * width * 3 + column] : 0);
  }
  const stream = pdf.context.flateStream(rows, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: width,
    Height: height,
    ColorSpace: 'DeviceRGB',
    BitsPerComponent: 8,
    DecodeParms: {
      Predictor: 12,
      Colors: 3,
      Columns: width,
      BitsPerComponent: 8,
    },
  });
  const pdfPage = pdf.addPage([300, 400]);
  const key = pdfPage.node.newXObject('Scan', pdf.context.register(stream));
  pdfPage.pushOperators(
    pushGraphicsState(),
    scale(300, 400),
    drawObject(key),
    popGraphicsState(),
  );
  await page.getByLabel('Choose PDF to compress').setInputFiles({
    name: 'flate-scan.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await pdf.save({ useObjectStreams: false })),
  });
  await page.getByLabel('Maximum PDF size (KB)').fill('0.001');
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Target not met.' }),
  ).toBeVisible();
  const output = await downloadPdf(page);
  const image = images(output)[0];
  expect(image.dict.get(PDFName.of('Filter'))).toEqual(PDFName.of('DCTDecode'));
  const pixel = await page.evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }),
      );
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return [...context.getImageData(32, 32, 1, 1).data];
    },
    [...image.getContents()],
  );
  expect(pixel[0]).toBeGreaterThan(200);
  expect(pixel[1]).toBeLessThan(60);
  expect(pixel[2]).toBeLessThan(60);
  // A compressed stream must not allocate past its declared pixel dimensions.
  stream.dict.set(PDFName.of('Width'), PDFNumber.of(16));
  stream.dict.set(PDFName.of('Height'), PDFNumber.of(16));
  stream.dict
    .lookup(PDFName.of('DecodeParms'), PDFDict)
    .set(PDFName.of('Columns'), PDFNumber.of(16));
  await page.getByLabel('Choose PDF to compress').setInputFiles({
    name: 'malformed-pixel-count.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await pdf.save({ useObjectStreams: false })),
  });
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(page.getByLabel('PDF compression result')).toContainText(
    'Some images could not be safely decoded',
  );
  const preserved = await downloadPdf(page);
  expect(images(preserved)[0].getContents()).toEqual(stream.getContents());
});

test('cancels compression and clears results when switching PDF tools on a small screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCompressor(page);
  const input = await jpegFixture(page);
  await page.getByLabel('Choose PDF to compress').setInputFiles(input);
  await expect(
    page.getByRole('button', { name: 'Compress PDF', exact: true }),
  ).toBeEnabled();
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
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Cancelled.' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Download compressed PDF' }),
  ).toHaveCount(0);
  await page.getByLabel('Maximum PDF size (KB)').fill('20000');
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Under your target.' }),
  ).toBeVisible();
  await expect(page.getByLabel('PDF compression result')).toContainText(
    'Original PDF returned unchanged',
  );
  await page.getByRole('tab', { name: 'Merge PDFs', exact: true }).click();
  await page.getByRole('tab', { name: 'Compress PDF', exact: true }).click();
  await expect(
    page.getByRole('link', { name: 'Download compressed PDF' }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test('protects signed PDFs by default, requires explicit rewriting consent, and validates custom targets', async ({
  page,
}) => {
  await openCompressor(page);
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 400]).drawText('Signed fixture');
  pdf.catalog.set(
    PDFName.of('Perms'),
    pdf.context.obj({
      DocMDP: pdf.context.register(
        pdf.context.obj({
          Type: 'Sig',
          ByteRange: [0, 1, 2, 3],
          Contents: PDFHexString.of('0102'),
        }),
      ),
    }),
  );
  const input = await pdf.save({ useObjectStreams: false });
  await page.getByLabel('Choose PDF to compress').setInputFiles({
    name: 'signed.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(input),
  });
  const consent = page.getByLabel(
    'Allow rewriting this signed PDF and invalidating its signatures',
  );
  await expect(consent).not.toBeChecked();
  await page.getByLabel('Maximum PDF size (KB)').fill('-1');
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('positive maximum size');
  await page.getByLabel('Maximum PDF size (KB)').fill('0.001');
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(page.getByLabel('PDF compression result')).toContainText(
    'original signed PDF was kept unchanged',
  );
  const size = await page
    .getByRole('link', { name: 'Download compressed PDF' })
    .evaluate(
      async (link: HTMLAnchorElement) =>
        (await (await fetch(link.href)).blob()).size,
    );
  expect(size).toBe(input.length);
  await consent.check();
  await page.getByLabel('Compression level').selectOption('lossless');
  await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
  await expect(page.getByLabel('PDF compression result')).toContainText(
    'digital signatures are invalidated',
  );
  expect((await downloadPdf(page)).getPageCount()).toBe(1);
});
