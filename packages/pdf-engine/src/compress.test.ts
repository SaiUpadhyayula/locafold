import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  StandardFonts,
  degrees,
} from 'pdf-lib';
import { compressPdf, type PdfCompressionOptions } from './compress';

const defaults: PdfCompressionOptions = {
  target: 100,
  level: 'lossless',
  allowDownscale: false,
  acknowledgeSignatures: false,
};

async function fixture(signed = false) {
  const document = await PDFDocument.create();
  const page = document.addPage([300, 400]);
  page.setRotation(degrees(90));
  page.setCropBox(5, 10, 290, 380);
  page.drawText('Selectable text survives', {
    x: 30,
    y: 200,
    font: await document.embedFont(StandardFonts.Helvetica),
  });
  const field = document.getForm().createTextField('saved');
  field.addToPage(page);
  field.setText('Keep my value');
  document.catalog.set(PDFName.of('Lang'), document.context.obj('en-US'));
  document.catalog.set(
    PDFName.of('StructTreeRoot'),
    document.context.obj({ Type: 'StructTreeRoot', K: [] }),
  );
  page.node.addAnnot(
    document.context.register(
      document.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [0, 0, 20, 20],
        A: { S: 'URI', URI: PDFHexString.fromText('https://example.com') },
      }),
    ),
  );
  if (signed)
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
  return document.save({ useObjectStreams: false });
}

describe('PDF compression', () => {
  it('reduces a classic PDF and retains text streams, forms, annotations, catalog structure and page geometry', async () => {
    const input = await fixture();
    const result = await compressPdf(input, defaults);
    expect(result.blob.size).toBeLessThan(input.length);
    expect(result.blob.type).toBe('application/pdf');
    expect(result.target).toBe('not-met');
    expect(result.imagesOptimized).toBe(0);
    const original = await PDFDocument.load(input);
    const output = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(output.catalog.toString()).toBe(original.catalog.toString());
    expect(output.getPageCount()).toBe(1);
    expect(output.getPage(0).getMediaBox()).toEqual(
      original.getPage(0).getMediaBox(),
    );
    expect(output.getPage(0).getCropBox()).toEqual(
      original.getPage(0).getCropBox(),
    );
    expect(output.getPage(0).getRotation()).toEqual(
      original.getPage(0).getRotation(),
    );
    expect(output.getForm().getTextField('saved').getText()).toBe(
      'Keep my value',
    );
    const originalStreams = original.getPage(0).node.Contents() as PDFArray;
    const outputStreams = output.getPage(0).node.Contents() as PDFArray;
    originalStreams.asArray().forEach((reference, index) => {
      const source = original.context.lookup(reference) as PDFRawStream;
      const copy = output.context.lookup(
        outputStreams.get(index),
      ) as PDFRawStream;
      expect(copy.getContents()).toEqual(source.getContents());
    });
    const annotations = output.getPage(0).node.Annots()!;
    expect(annotations.size()).toBe(2);
    const link = output.context.lookup(annotations.get(1), PDFDict);
    expect(link.lookup(PDFName.of('A'), PDFDict).get(PDFName.of('S'))).toEqual(
      PDFName.of('URI'),
    );
  });

  it('keeps signed bytes unchanged unless rewriting was explicitly permitted and treats target equality as failure', async () => {
    const input = await fixture(true);
    const equal = await compressPdf(input, {
      ...defaults,
      target: input.length,
    });
    expect(equal.target).toBe('not-met');
    expect(equal.unchanged).toBe(true);
    expect(new Uint8Array(await equal.blob.arrayBuffer())).toEqual(input);
    const under = await compressPdf(input, {
      ...defaults,
      target: input.length + 1,
    });
    expect(under.target).toBe('met');
    expect(under.unchanged).toBe(true);
    const permitted = await compressPdf(input, {
      ...defaults,
      acknowledgeSignatures: true,
    });
    expect(permitted.blob.size).toBeLessThan(input.length);
    expect(permitted.warnings.join(' ')).toContain('digital signatures');
  });

  it('returns the original without increasing size when it is already below the target', async () => {
    const input = await fixture();
    const result = await compressPdf(input, {
      ...defaults,
      target: input.length + 1,
      level: 'balanced',
    });
    expect(result.unchanged).toBe(true);
    expect(result.target).toBe('met');
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(input);
  });

  it('reports unsupported image codecs honestly while still trying lossless compaction', async () => {
    const document = await PDFDocument.create();
    const page = document.addPage([300, 400]);
    const image = document.context.stream(new Uint8Array([0]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 8,
      Height: 8,
      BitsPerComponent: 1,
      ColorSpace: 'DeviceGray',
      Filter: 'CCITTFaxDecode',
    });
    page.node.newXObject('Scan', document.context.register(image));
    const input = await document.save({ useObjectStreams: false });
    const result = await compressPdf(input, { ...defaults, level: 'balanced' });
    expect(result.imagesOptimized).toBe(0);
    expect(result.target).toBe('not-met');
    expect(result.warnings.join(' ')).toContain('unsupported');
    const output = await PDFDocument.load(await result.blob.arrayBuffer());
    const images = output.context
      .enumerateIndirectObjects()
      .filter(
        ([, value]) =>
          value instanceof PDFRawStream &&
          value.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
      );
    expect((images[0][1] as PDFRawStream).getContents()).toEqual(
      image.getContents(),
    );
  });

  it('rejects invalid targets and incompatible lossless/downscale settings', async () => {
    const input = await fixture();
    for (const target of [
      0,
      -1,
      NaN,
      Infinity,
      1.1,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      await expect(compressPdf(input, { ...defaults, target })).rejects.toThrow(
        'positive target',
      );
    await expect(
      compressPdf(input, { ...defaults, allowDownscale: true }),
    ).rejects.toThrow('Lossless');
  });
});
