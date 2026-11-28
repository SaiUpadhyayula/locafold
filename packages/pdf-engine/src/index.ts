import {
  PDFDocument,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFArray,
  EncryptedPDFError,
  PDFObject,
  PDFNumber,
  PDFString,
  PDFHexString,
  PDFBool,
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
  warnings: string[];
  previewLimited: boolean;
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

// Inspect features in their actual PDF context. Unreferenced objects and arbitrary
// dictionary keys (e.g. glyph names in font encodings) do not describe live features.
function inspectDocument(document: PDFDocument): PdfInspection {
  const blockers = new Set<string>();
  const warnings = new Set<string>();
  let previewLimited = false;
  const name = PDFName.of;
  const lookup = (dictionary: PDFDict, key: string) =>
    document.context.lookup(dictionary.get(name(key)));
  const preferences = new Set([
    'Type',
    'Pages',
    'Metadata',
    'Lang',
    'Version',
    'ViewerPreferences',
    'PageLayout',
    'PageMode',
    'AcroForm',
  ]);
  for (const key of document.catalog.keys()) {
    if (key === name('OCProperties'))
      blockers.add(
        'PDF layer visibility cannot yet be preserved when merging.',
      );
    else if (!preferences.has(key.decodeText()))
      warnings.add(
        'Document-level bookmarks, accessibility tags, attachments, scripts and other structure will not be carried into the merged PDF.',
      );
  }
  const form = lookup(document.catalog, 'AcroForm');
  if (form !== undefined) {
    if (!(form instanceof PDFDict))
      blockers.add('The PDF form structure could not be read safely.');
    else {
      const xfa = lookup(form, 'XFA');
      if (xfa !== undefined && !(xfa instanceof PDFArray && xfa.size() === 0))
        blockers.add(
          'XFA forms cannot yet be merged without changing their appearance.',
        );
      const fields = lookup(form, 'Fields');
      if (
        fields instanceof PDFArray &&
        fields.size() > 0 &&
        lookup(form, 'NeedAppearances') === PDFBool.True
      )
        blockers.add(
          'Form values need updated PDF appearances. Save a read-only copy in the original application before merging.',
        );
      if (fields instanceof PDFArray && fields.size() > 0)
        warnings.add(
          'Form fields will become read-only using their existing PDF appearances.',
        );
      else if (fields !== undefined && !(fields instanceof PDFArray))
        blockers.add('The PDF form structure could not be read safely.');
    }
  }
  function checkSignature(value: PDFObject | undefined) {
    if (!(value instanceof PDFDict)) return;
    const range = lookup(value, 'ByteRange');
    const contents = lookup(value, 'Contents');
    if (
      range instanceof PDFArray &&
      range.size() >= 4 &&
      range.size() % 2 === 0 &&
      range.asArray().every((entry) => {
        const value = document.context.lookup(entry);
        return (
          value instanceof PDFNumber &&
          Number.isSafeInteger(value.asNumber()) &&
          value.asNumber() >= 0
        );
      }) &&
      range
        .asArray()
        .some(
          (entry, index) =>
            index % 2 === 1 &&
            (document.context.lookup(entry) as PDFNumber).asNumber() > 0,
        ) &&
      (contents instanceof PDFString || contents instanceof PDFHexString) &&
      contents.asBytes().some((byte) => byte !== 0)
    )
      warnings.add(
        'Existing digital signatures will not remain valid in the merged PDF. Signature authenticity is not checked.',
      );
  }
  // Follow only reachable objects, resolving indirect dimensions before testing them.
  const visited = new Set<PDFObject>();
  function visit(value: PDFObject | undefined) {
    if (!value || visited.has(value)) return;
    visited.add(value);
    const resolved = document.context.lookup(value);
    if (resolved !== value) {
      visit(resolved);
      return;
    }
    if (value instanceof PDFArray) {
      value.asArray().forEach(visit);
      return;
    }
    const dictionary =
      value instanceof PDFRawStream
        ? value.dict
        : value instanceof PDFDict
          ? value
          : undefined;
    if (!dictionary) return;
    checkSignature(dictionary);
    if (value instanceof PDFRawStream && dictionary.has(name('F')))
      blockers.add('External file streams are not supported for merging.');
    if (
      [name('OCG'), name('OCMD')].includes(
        dictionary.get(name('Type')) as PDFName,
      )
    )
      blockers.add(
        'PDF layer visibility cannot yet be preserved when merging.',
      );
    if (lookup(dictionary, 'Subtype') === name('Image')) {
      const width = lookup(dictionary, 'Width');
      const height = lookup(dictionary, 'Height');
      if (
        !(width instanceof PDFNumber) ||
        !(height instanceof PDFNumber) ||
        !Number.isSafeInteger(width.asNumber()) ||
        !Number.isSafeInteger(height.asNumber()) ||
        width.asNumber() <= 0 ||
        height.asNumber() <= 0
      )
        blockers.add('An embedded image has invalid dimensions.');
      else if (width.asNumber() * height.asNumber() > 24_000_000)
        previewLimited = true;
    }
    for (const [key, child] of dictionary.entries()) {
      // Parents lead back into page trees and unused form/document structures.
      if (key !== name('Parent') && key !== name('P')) visit(child);
    }
  }
  visit(document.catalog);
  for (const page of document.getPages()) {
    // Inherited resources may live in a parent page-tree node.
    visit(page.node.Resources());
    if (page.node.has(name('AA')) || page.node.has(name('PresSteps')))
      warnings.add(
        'Page and annotation actions and link destinations will be removed.',
      );
    const annotations = page.node.Annots();
    if (annotations)
      for (const reference of annotations.asArray()) {
        const annotation = document.context.lookup(reference);
        if (!(annotation instanceof PDFDict)) {
          blockers.add('A PDF annotation could not be read safely.');
          continue;
        }
        if (
          annotation.has(name('A')) ||
          annotation.has(name('AA')) ||
          annotation.has(name('Dest'))
        )
          warnings.add(
            'Page and annotation actions and link destinations will be removed.',
          );
        if (
          annotation.get(name('Subtype')) === name('Widget') &&
          !(form instanceof PDFDict)
        )
          blockers.add('A form widget has no document form structure.');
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
      blockers.add('Page dimensions or rotation exceed the supported limits.');
  }
  return {
    pages,
    blockers: [...blockers],
    warnings: [...warnings],
    previewLimited,
  };
}

function preparePageCopy(document: PDFDocument) {
  const name = PDFName.of;
  const form = document.catalog.lookupMaybe(name('AcroForm'), PDFDict);
  const fields = form?.lookupMaybe(name('Fields'), PDFArray);
  if (fields && fields.size() > 0) {
    try {
      const pdfForm = document.getForm();
      for (const field of pdfForm.getFields()) {
        const widgets = field.acroField.getWidgets();
        if (
          widgets.length > 0 &&
          widgets.every((widget) => {
            const rectangle = widget.getRectangle();
            return rectangle.width === 0 || rectangle.height === 0;
          })
        ) {
          // Invisible signature/form placeholders have no appearance to draw.
          // Remove their field references only after the feature-change consent.
          for (const page of document.getPages()) {
            const annotations = page.node.Annots();
            if (!annotations) continue;
            for (let index = annotations.size() - 1; index >= 0; index--) {
              const value = document.context.lookup(annotations.get(index));
              if (widgets.some((widget) => widget.dict === value))
                annotations.remove(index);
            }
          }
          pdfForm.acroForm.removeField(field.acroField);
        }
      }
      // Existing appearance streams remain PDF graphics. No page or scanned image
      // is rendered or re-encoded, and missing appearances never get invented.
      pdfForm.flatten({ updateFieldAppearances: false });
    } catch {
      throw new Error(
        'An existing form appearance could not be preserved. Export a read-only PDF from the original application and try again.',
      );
    }
  }
  for (const page of document.getPages()) {
    for (const key of ['AA', 'PresSteps', 'StructParents'])
      page.node.delete(name(key));
    const annotations = page.node.Annots();
    if (!annotations) continue;
    for (let index = annotations.size() - 1; index >= 0; index--) {
      const reference = annotations.get(index);
      const annotation = document.context.lookup(reference);
      // pdf-lib deletes flattened widget objects but may leave their old refs
      // in /Annots. They must not become dangling references in the export.
      if (annotation === undefined) {
        annotations.remove(index);
        continue;
      }
      if (!(annotation instanceof PDFDict)) continue;
      if (annotation.get(name('Subtype')) === name('Widget'))
        throw new Error(
          'A form widget could not be converted to a read-only PDF appearance.',
        );
      for (const key of ['A', 'AA', 'Dest', 'P', 'StructParent'])
        annotation.delete(name(key));
    }
  }
}

export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  return inspectDocument(await loadPdf(bytes));
}

export async function mergePdfs(
  inputs: Uint8Array[],
  order: PdfPageSource[],
  progress: (stage: string) => void = () => {},
  options: { acknowledgeFeatureChanges?: boolean } = {},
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
    if (
      inspection.warnings.length &&
      options.acknowledgeFeatureChanges !== true
    )
      throw new Error(
        'Review and acknowledge the PDF feature changes before merging.',
      );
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
  for (const document of documents) preparePageCopy(document);
  const output = await PDFDocument.create();
  const copied = [];
  for (const document of documents) {
    progress('Copying original PDF pages');
    copied.push(await output.copyPages(document, document.getPageIndices()));
  }
  for (const [index, source] of order.entries()) {
    progress(`Copying page ${index + 1} of ${count}`);
    const page = copied[source.file][source.page];
    output.addPage(page);
    for (const reference of page.node.Annots()?.asArray() ?? []) {
      const annotation = output.context.lookup(reference);
      if (annotation instanceof PDFDict)
        annotation.set(PDFName.of('P'), page.ref);
    }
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
