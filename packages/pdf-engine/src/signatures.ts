import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
} from 'pdf-lib';

// Structural detection only; empty signing placeholders are not signed documents.
export function isSignedDictionary(document: PDFDocument, dictionary: PDFDict) {
  const range = document.context.lookup(
    dictionary.get(PDFName.of('ByteRange')),
  );
  const contents = document.context.lookup(
    dictionary.get(PDFName.of('Contents')),
  );
  return (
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
  );
}
