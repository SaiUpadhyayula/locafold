import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFDict,
  PDFNumber,
  PDFHexString,
  drawObject,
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

  it('does not mistake unused objects, glyph keys, preferences or empty forms for live PDF features', async () => {
    const document = await fixture('SCAN');
    document.catalog.set(PDFName.of('Lang'), document.context.obj('en-US'));
    document.catalog.set(
      PDFName.of('ViewerPreferences'),
      document.context.obj({ DisplayDocTitle: true }),
    );
    document.catalog.set(
      PDFName.of('AcroForm'),
      document.context.obj({ Fields: [], XFA: [] }),
    );
    document.context.register(
      document.context.obj({
        Type: 'Sig',
        ByteRange: [0, 1, 2, 3],
        Contents: PDFHexString.of('0102'),
        FT: 'Sig',
        AcroForm: {},
        Annots: [{}],
        A: {},
        StructTreeRoot: {},
      }),
    );
    // An arbitrary dictionary key in a reachable resource is not an action.
    document
      .getPage(0)
      .node.Resources()!
      .set(
        PDFName.of('GlyphNames'),
        document.context.obj({ A: 1, FT: 2, ByteRange: 3 }),
      );
    const bytes = await document.save();
    expect(await inspectPdf(bytes)).toMatchObject({
      blockers: [],
      warnings: [],
      previewLimited: false,
    });
    const output = await mergePdfs(
      [bytes, bytes],
      [
        { file: 0, page: 0 },
        { file: 1, page: 0 },
      ],
    );
    expect(
      (await PDFDocument.load(await output.blob.arrayBuffer())).getPageCount(),
    ).toBe(2);
  });

  it('copies large scanned-image streams unchanged and resolves indirect image dimensions', async () => {
    for (const [width, height] of [
      [1, 1],
      [6000, 4001],
    ]) {
      const document = await fixture('SCAN');
      const stream = document.context.flateStream(
        new Uint8Array(width * height),
        {
          Type: 'XObject',
          Subtype: 'Image',
          Width: document.context.register(PDFNumber.of(width)),
          Height: document.context.register(PDFNumber.of(height)),
          ColorSpace: 'DeviceGray',
          BitsPerComponent: 8,
        },
      );
      const key = document
        .getPage(0)
        .node.newXObject('Scan', document.context.register(stream));
      document.getPage(0).pushOperators(drawObject(key));
      const bytes = await document.save();
      expect(await inspectPdf(bytes)).toMatchObject({
        blockers: [],
        warnings: [],
        previewLimited: width * height > 24_000_000,
      });
      const result = await mergePdfs(
        [bytes, bytes],
        [
          { file: 0, page: 0 },
          { file: 1, page: 0 },
        ],
      );
      const output = await PDFDocument.load(await result.blob.arrayBuffer());
      const objects = output
        .getPage(0)
        .node.Resources()!
        .lookup(PDFName.of('XObject'), PDFDict);
      const copied = output.context.lookup(objects.get(key));
      expect(copied).toBeInstanceOf(PDFRawStream);
      expect((copied as PDFRawStream).getContents()).toEqual(
        stream.getContents(),
      );
    }
  });

  it('requires consent for document structures and active signatures, but not unsigned signature placeholders', async () => {
    const document = await fixture('TAGGED');
    document.catalog.set(
      PDFName.of('StructTreeRoot'),
      document.context.obj({ Type: 'StructTreeRoot', K: [] }),
    );
    const unsigned = document.context.obj({
      Type: 'Sig',
      ByteRange: [0, 0, 0, 0],
      Contents: PDFHexString.of('0000'),
    });
    document.catalog.set(
      PDFName.of('Perms'),
      document.context.obj({ DocMDP: document.context.register(unsigned) }),
    );
    let bytes = await document.save();
    expect(
      (await inspectPdf(bytes)).warnings.some((warning) =>
        warning.includes('digital signatures'),
      ),
    ).toBe(false);
    unsigned.set(PDFName.of('Contents'), PDFHexString.of('0102'));
    unsigned.set(PDFName.of('ByteRange'), document.context.obj([0, 1, 2, 3]));
    bytes = await document.save();
    const inspection = await inspectPdf(bytes);
    expect(inspection.blockers).toEqual([]);
    expect(
      inspection.warnings.some((warning) =>
        warning.includes('digital signatures'),
      ),
    ).toBe(true);
    const order = [
      { file: 0, page: 0 },
      { file: 1, page: 0 },
    ];
    await expect(mergePdfs([bytes, bytes], order)).rejects.toThrow(
      'acknowledge',
    );
    const merged = await mergePdfs([bytes, bytes], order, undefined, {
      acknowledgeFeatureChanges: true,
    });
    const output = await PDFDocument.load(await merged.blob.arrayBuffer());
    expect(output.catalog.has(PDFName.of('StructTreeRoot'))).toBe(false);
    expect(output.catalog.has(PDFName.of('Perms'))).toBe(false);
    expect(content(output, 0)).toEqual(
      content(await PDFDocument.load(bytes), 0),
    );
  });

  it('keeps existing form appearances as PDF graphics and removes actions only after consent', async () => {
    const document = await fixture('FORM');
    const field = document.getForm().createTextField('field');
    field.addToPage(document.getPage(0));
    field.setText('Saved value');
    document.getForm().updateFieldAppearances();
    document
      .getPage(0)
      .node.set(
        PDFName.of('AA'),
        document.context.obj({ O: { S: 'JavaScript', JS: 'do not execute' } }),
      );
    const link = document.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [0, 0, 20, 20],
      A: { S: 'URI', URI: document.context.obj('https://example.com') },
    });
    document.getPage(0).node.addAnnot(document.context.register(link));
    const bytes = await document.save();
    expect((await inspectPdf(bytes)).blockers).toEqual([]);
    const order = [
      { file: 0, page: 0 },
      { file: 1, page: 0 },
    ];
    await expect(mergePdfs([bytes, bytes], order)).rejects.toThrow(
      'acknowledge',
    );
    const merged = await mergePdfs([bytes, bytes], order, undefined, {
      acknowledgeFeatureChanges: true,
    });
    const output = await PDFDocument.load(await merged.blob.arrayBuffer());
    expect(output.getForm().getFields()).toHaveLength(0);
    expect(output.getPage(0).node.has(PDFName.of('AA'))).toBe(false);
    expect(
      output
        .getPage(0)
        .node.Resources()!
        .lookup(PDFName.of('XObject'), PDFDict)
        .keys().length,
    ).toBeGreaterThan(0);
    const annotations = output.getPage(0).node.Annots()!;
    expect(annotations.size()).toBe(1);
    const annotation = output.context.lookup(annotations.get(0), PDFDict);
    expect(annotation.has(PDFName.of('A'))).toBe(false);
    expect(annotation.get(PDFName.of('P'))).toEqual(output.getPage(0).ref);
  });

  it('blocks unsupported XFA forms and optional layers instead of silently changing appearances', async () => {
    for (const feature of ['XFA', 'OCProperties']) {
      const document = await fixture('UNSUPPORTED');
      document.catalog.set(
        PDFName.of(feature === 'XFA' ? 'AcroForm' : feature),
        document.context.obj(
          feature === 'XFA'
            ? { XFA: [PDFHexString.of('0102')], Fields: [] }
            : { OCGs: [] },
        ),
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
          undefined,
          { acknowledgeFeatureChanges: true },
        ),
      ).rejects.toThrow();
    }
  });

  it('merges invisible signed widgets after consent without requiring a nonexistent appearance', async () => {
    const document = await fixture('SIGNED SCAN');
    const field = document.getForm().createTextField('signature');
    field.addToPage(document.getPage(0), {
      width: 0,
      height: 0,
      borderWidth: 0,
    });
    const widget = field.acroField.getWidgets()[0];
    widget.dict.set(PDFName.of('Rect'), document.context.obj([0, 0, 0, 0]));
    widget.dict.delete(PDFName.of('AP'));
    field.acroField.dict.set(PDFName.of('FT'), PDFName.of('Sig'));
    field.acroField.dict.set(
      PDFName.of('V'),
      document.context.register(
        document.context.obj({
          Type: 'Sig',
          ByteRange: [0, 1, 2, 3],
          Contents: PDFHexString.of('0102'),
        }),
      ),
    );
    const bytes = await document.save({ updateFieldAppearances: false });
    expect(
      (await inspectPdf(bytes)).warnings.some((warning) =>
        warning.includes('digital signatures'),
      ),
    ).toBe(true);
    const result = await mergePdfs(
      [bytes, bytes],
      [
        { file: 0, page: 0 },
        { file: 1, page: 0 },
      ],
      undefined,
      { acknowledgeFeatureChanges: true },
    );
    const output = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(output.getForm().getFields()).toHaveLength(0);
    expect(output.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
    expect(content(output, 0)).toEqual(
      content(await PDFDocument.load(bytes), 0),
    );
  });

  it('refuses to discard a visible form field with no saved appearance', async () => {
    const document = await fixture('FORM');
    const field = document.getForm().createTextField('field');
    field.addToPage(document.getPage(0));
    field.acroField.getWidgets()[0].dict.delete(PDFName.of('AP'));
    const bytes = await document.save({ updateFieldAppearances: false });
    await expect(
      mergePdfs(
        [bytes, bytes],
        [
          { file: 0, page: 0 },
          { file: 1, page: 0 },
        ],
        undefined,
        { acknowledgeFeatureChanges: true },
      ),
    ).rejects.toThrow('appearance could not be preserved');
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
