import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
  degrees,
  StandardFonts,
} from 'pdf-lib';
import { inspectPdf, mergePdfs } from './index';

async function fixture(label: string, width = 300) {
  const document = await PDFDocument.create();
  const page = document.addPage([width, 500]);
  page.setCropBox(10, 20, width - 20, 460);
  page.setRotation(degrees(90));
  page.drawText(label, {
    font: await document.embedFont(StandardFonts.Helvetica),
    x: 40,
    y: 100,
  });
  return document;
}

function content(document: PDFDocument, page: number) {
  const streams = document.getPage(page).node.Contents();
  if (streams instanceof PDFRawStream)
    return [decodePDFRawStream(streams).decode()];
  if (!(streams instanceof PDFArray))
    throw new Error('Expected content streams.');
  return streams.asArray().map((ref) => {
    const stream = document.context.lookup(ref);
    if (!(stream instanceof PDFRawStream))
      throw new Error('Expected a PDF stream.');
    return decodePDFRawStream(stream).decode();
  });
}

describe('PDF merge', () => {
  it('exports all pages in requested order with original streams, fonts, boxes and rotation', async () => {
    const first = await fixture('FIRST', 300);
    first
      .addPage([200, 400])
      .drawRectangle({ x: 20, y: 30, width: 40, height: 50 });
    const second = await fixture('SECOND', 400);
    const inputs = [await first.save(), await second.save()];
    const originals = await Promise.all(
      inputs.map((bytes) => PDFDocument.load(bytes)),
    );
    const order = [
      { file: 1, page: 0 },
      { file: 0, page: 1 },
      { file: 0, page: 0 },
    ];
    const result = await mergePdfs(inputs, order);
    expect(result.blob.type).toBe('application/pdf');
    const exported = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(exported.getPageCount()).toBe(3);
    order.forEach((source, index) => {
      const original = originals[source.file];
      expect(content(exported, index)).toEqual(content(original, source.page));
      expect(exported.getPage(index).getMediaBox()).toEqual(
        original.getPage(source.page).getMediaBox(),
      );
      expect(exported.getPage(index).getCropBox()).toEqual(
        original.getPage(source.page).getCropBox(),
      );
      expect(exported.getPage(index).getRotation()).toEqual(
        original.getPage(source.page).getRotation(),
      );
    });
    expect(
      exported.getPage(0).node.Resources()?.lookup(PDFName.of('Font')),
    ).toBeDefined();
  });

  it('blocks forms, links, signatures, actions and unknown document structures', async () => {
    for (const feature of ['form', 'link', 'signature', 'action', 'unknown']) {
      const document = await fixture('FEATURE');
      if (feature === 'form')
        document
          .getForm()
          .createTextField('field')
          .addToPage(document.getPage(0));
      if (feature === 'link')
        document
          .getPage(0)
          .node.set(
            PDFName.of('Annots'),
            document.context.obj([
              { Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 20, 20] },
            ]),
          );
      if (feature === 'signature')
        document.context.register(
          document.context.obj({ Type: 'Sig', ByteRange: [0, 1, 2, 3] }),
        );
      if (feature === 'action')
        document.addJavaScript('script', 'app.alert("fixture")');
      if (feature === 'unknown')
        document.catalog.set(
          PDFName.of('UnknownFeature'),
          document.context.obj({ Enabled: true }),
        );
      const bytes = await document.save();
      expect((await inspectPdf(bytes)).blockers.length).toBeGreaterThan(0);
      await expect(
        mergePdfs(
          [bytes, bytes],
          [
            { file: 0, page: 0 },
            { file: 1, page: 0 },
          ],
        ),
      ).rejects.toThrow();
    }
  });

  it('rejects duplicate, omitted, out-of-range and fractional page references', async () => {
    const bytes = await (await fixture('PAGE')).save();
    for (const order of [
      [],
      [
        { file: 0, page: 0 },
        { file: 0, page: 0 },
      ],
      [
        { file: 0, page: 0 },
        { file: 1, page: 1 },
      ],
      [
        { file: 0, page: 0 },
        { file: 1, page: 0.5 },
      ],
    ]) {
      await expect(mergePdfs([bytes, bytes], order)).rejects.toThrow(
        'Include every source page exactly once.',
      );
    }
  });

  it('rejects invalid, corrupt, encrypted and oversized inputs with actionable errors', async () => {
    await expect(
      inspectPdf(new TextEncoder().encode('not a pdf')),
    ).rejects.toThrow('not a PDF');
    await expect(
      inspectPdf(new TextEncoder().encode('%PDF-corrupt')),
    ).rejects.toThrow('could not be read safely');
    await expect(inspectPdf(new Uint8Array(20_000_001))).rejects.toThrow(
      '20 MB',
    );
    const encrypted = await fixture('ENCRYPTED');
    encrypted.context.trailerInfo.Encrypt = encrypted.context.register(
      encrypted.context.obj({ Filter: 'Standard' }),
    );
    await expect(inspectPdf(await encrypted.save())).rejects.toThrow(
      'unlocked copy',
    );
  });
});
