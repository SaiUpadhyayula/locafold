import {
  PDFDocument,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFArray,
  EncryptedPDFError,
} from 'pdf-lib';

import { PDF_LIMITS } from './limits';
export { PDF_LIMITS } from './limits';

export interface PdfPageInfo {
  width: number;
  height: number;
  rotation: number;
  mediaBox: { x: number; y: number; width: number; height: number };
  cropBox: { x: number; y: number; width: number; height: number };
}

export interface PdfInspection {
  pages: PdfPageInfo[];
  blockers: string[];
}

export interface PdfPageSource {
  file: number;
  page: number;
}
export interface PdfMergeResult {
  blob: Blob;
  pageCount: number;
}

async function loadPdf(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > PDF_LIMITS.bytes)
    throw new Error('Choose PDFs up to 20 MB each.');
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-')
    throw new Error('This file is not a PDF. Choose a valid PDF document.');
  try {
    const document = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: true,
      capNumbers: false,
    });
    if (!document.getPageCount() || document.getPageCount() > PDF_LIMITS.pages)
      throw new Error('Use PDFs with 1 to 200 pages.');
    return document;
  } catch (error) {
    if (
      error instanceof EncryptedPDFError ||
      (error instanceof Error && error.message.includes('encrypted'))
    )
      throw new Error(
        'Encrypted PDFs are not supported. Provide an unlocked copy.',
      );
    if (
      error instanceof Error &&
      error.message === 'Use PDFs with 1 to 200 pages.'
    )
      throw error;
    throw new Error(
      'This PDF could not be read safely. Try exporting a new copy.',
    );
  }
}

// This adapter deliberately supports a narrow, tested subset. Unknown document-level
// structures are blockers, not evidence that copying pages will preserve them.
function inspectDocument(document: PDFDocument): PdfInspection {
  const blockers = new Set<string>();
  const allowedCatalog = new Set(['Type', 'Pages', 'Metadata']);
  for (const key of document.catalog.keys()) {
    if (!allowedCatalog.has(key.decodeText()))
      blockers.add('Document-level features are not yet verified for merging.');
  }
  const unsupported = new Map([
    ['AcroForm', 'Forms are not yet supported for merging.'],
    ['FT', 'Form fields or signatures are not yet supported for merging.'],
    [
      'ByteRange',
      'Signed PDFs cannot be merged while retaining signature validity.',
    ],
    ['Annots', 'Annotations and links are not yet supported for merging.'],
    ['A', 'PDF actions are not supported for merging.'],
    ['AA', 'PDF actions are not supported for merging.'],
    ['OpenAction', 'PDF actions are not supported for merging.'],
    ['JavaScript', 'PDF scripting is not supported for merging.'],
    ['JS', 'PDF scripting is not supported for merging.'],
    ['EF', 'Embedded files are not supported for merging.'],
    ['OCProperties', 'Optional content is not yet supported for merging.'],
    ['OC', 'Optional content is not yet supported for merging.'],
    [
      'StructTreeRoot',
      'Tagged document structure is not yet supported for merging.',
    ],
  ]);
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    const dictionaries: PDFDict[] = [];
    const visit = (value: unknown) => {
      if (value instanceof PDFRawStream) {
        if (value.dict.has(PDFName.of('F')))
          blockers.add('External file streams are not supported for merging.');
        visit(value.dict);
      } else if (value instanceof PDFDict) {
        dictionaries.push(value);
        for (const [, child] of value.entries()) visit(child);
      } else if (Array.isArray(value)) value.forEach(visit);
      // PDFArray values may contain direct dictionaries, too.
      else if (
        value &&
        typeof value === 'object' &&
        'asArray' in value &&
        typeof value.asArray === 'function'
      )
        (value.asArray() as unknown[]).forEach(visit);
    };
    visit(object);
    for (const dictionary of dictionaries) {
      if (dictionary.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
        const width = Number(dictionary.get(PDFName.of('Width'))?.toString());
        const height = Number(dictionary.get(PDFName.of('Height'))?.toString());
        if (
          !Number.isSafeInteger(width) ||
          !Number.isSafeInteger(height) ||
          width <= 0 ||
          height <= 0 ||
          width * height > 24_000_000
        )
          blockers.add(
            'Embedded images must be at most 24 megapixels for preview.',
          );
      }
      for (const key of dictionary.keys()) {
        if (key === PDFName.of('Annots')) {
          const annotations = dictionary.lookup(key);
          if (annotations instanceof PDFArray && annotations.size() === 0)
            continue;
        }
        const reason = unsupported.get(key.decodeText());
        if (reason) blockers.add(reason);
      }
      if (dictionary.get(PDFName.of('Type')) === PDFName.of('Sig'))
        blockers.add(
          'Signed PDFs cannot be merged while retaining signature validity.',
        );
    }
  }
  const pages = document.getPages().map((page) => ({
    ...page.getSize(),
    rotation: page.getRotation().angle,
    mediaBox: page.getMediaBox(),
    cropBox: page.getCropBox(),
  }));
  for (const page of pages) {
    if (
      ![page.width, page.height].every(
        (value) => Number.isFinite(value) && value > 0 && value <= 14_400,
      ) ||
      !Number.isFinite(page.rotation) ||
      page.rotation % 90 !== 0
    )
      blockers.add(
        'Page dimensions or rotation exceed the supported preview limits.',
      );
  }
  return { pages, blockers: [...blockers] };
}

export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  return inspectDocument(await loadPdf(bytes));
}

export async function mergePdfs(
  inputs: Uint8Array[],
  order: PdfPageSource[],
  progress: (stage: string) => void = () => {},
): Promise<PdfMergeResult> {
  if (
    inputs.length < 2 ||
    inputs.length > PDF_LIMITS.files ||
    inputs.reduce((sum, bytes) => sum + bytes.length, 0) > PDF_LIMITS.totalBytes
  )
    throw new Error('Choose 2 to 20 PDFs, up to 40 MB in total.');
  const documents: PDFDocument[] = [];
  let count = 0;
  for (const bytes of inputs) {
    progress('Checking PDF preservation');
    const document = await loadPdf(bytes);
    const inspection = inspectDocument(document);
    if (inspection.blockers.length)
      throw new Error(inspection.blockers.join(' '));
    count += inspection.pages.length;
    documents.push(document);
  }
  if (count > PDF_LIMITS.pages)
    throw new Error('Merge up to 200 pages in one job.');
  const seen = new Set<string>();
  if (order.length !== count)
    throw new Error('Include every source page exactly once.');
  for (const source of order) {
    const key = `${source.file}:${source.page}`;
    if (
      !Number.isInteger(source.file) ||
      !Number.isInteger(source.page) ||
      source.page < 0 ||
      !documents[source.file] ||
      source.page >= documents[source.file].getPageCount() ||
      seen.has(key)
    )
      throw new Error('Include every source page exactly once.');
    seen.add(key);
  }
  const output = await PDFDocument.create();
  for (const [index, source] of order.entries()) {
    progress(`Copying page ${index + 1} of ${count}`);
    const [page] = await output.copyPages(documents[source.file], [
      source.page,
    ]);
    output.addPage(page);
  }
  const bytes = await output.save();
  const verified = await PDFDocument.load(bytes, { updateMetadata: false });
  if (verified.getPageCount() !== count)
    throw new Error('Output verification failed. No download was created.');
  for (const [index, source] of order.entries()) {
    const original = documents[source.file].getPage(source.page);
    const copy = verified.getPage(index);
    for (const getBox of [
      'getMediaBox',
      'getCropBox',
      'getBleedBox',
      'getTrimBox',
      'getArtBox',
    ] as const) {
      if (JSON.stringify(original[getBox]()) !== JSON.stringify(copy[getBox]()))
        throw new Error('Output page dimensions could not be preserved.');
    }
    if (original.getRotation().angle !== copy.getRotation().angle)
      throw new Error('Output page rotation could not be preserved.');
  }
  return {
    blob: new Blob([Uint8Array.from(bytes).buffer], {
      type: 'application/pdf',
    }),
    pageCount: count,
  };
}
