import { PDFDocument, EncryptedPDFError } from 'pdf-lib';
import { PDF_LIMITS } from './limits';

export async function loadPdf(bytes: Uint8Array) {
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
