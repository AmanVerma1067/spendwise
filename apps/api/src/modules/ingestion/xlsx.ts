import { SaxesParser } from 'saxes';
import { fromBufferPromise } from 'yauzl';
import {
  CSV_MAX_COLUMNS,
  CSV_MAX_DATA_ROWS,
  CSV_MAX_FIELD_LENGTH,
  type ParsedCsvRecord,
} from '../documents/csv-parser.util';

// Read only data XML, without extracting files, resolving links or evaluating formulas.
// Numeric cells remain decimal text throughout. Reject unsupported workbook structures.
function invalid(): never {
  throw new Error('Unsupported workbook');
}
async function workbookParts(bytes: Buffer) {
  const zip = await fromBufferPromise(bytes, { lazyEntries: true });
  const parts = new Map<string, string>();
  try {
    let remaining = 16 * 1024 * 1024;
    if (zip.entryCount > 128) invalid();
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (/^xl\/worksheets\/[^/]+\.xml$/.test(name) && name !== 'xl/worksheets/sheet1.xml')
        invalid();
      if (!['xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml'].includes(name))
        continue;
      if (parts.has(name) || entry.uncompressedSize > remaining || entry.isEncrypted()) invalid();
      const chunks: Buffer[] = [];
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        remaining -= chunk.length;
        if (remaining < 0) invalid();
        chunks.push(chunk);
      }
      const xml = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
      if (/<!DOCTYPE/i.test(xml)) invalid();
      parts.set(name, xml);
    }
    return parts;
  } finally {
    zip.close();
  }
}
export async function spreadsheetRecords(bytes: Buffer): Promise<ParsedCsvRecord[]> {
  const parts = await workbookParts(bytes);
  const workbook = parts.get('xl/workbook.xml') ?? invalid();
  if (/date1904=["'](?:1|true)/i.test(workbook)) invalid();
  const strings: string[] = [];
  let text = '',
    capture = false;
  const shared = parts.get('xl/sharedStrings.xml');
  if (shared) {
    const xml = new SaxesParser();
    xml.on('opentag', (t) => {
      if (t.name === 'si') text = '';
      capture = t.name === 't';
    });
    xml.on('text', (v) => {
      if (capture) text += v;
    });
    xml.on('closetag', (t) => {
      capture = false;
      if (t.name === 'si') {
        if (text.length > CSV_MAX_FIELD_LENGTH || strings.length > 160032) invalid();
        strings.push(text);
      }
    });
    xml.write(shared).close();
  }
  const rows: ParsedCsvRecord[] = [];
  const xml = new SaxesParser();
  let fields: string[] = [],
    rowNumber = 0,
    index = 0,
    type = '',
    size = 0;
  xml.on('opentag', (tag) => {
    const { name, attributes } = tag;
    if (name === 'f') invalid();
    if (name === 'row') {
      const next = Number(attributes.r ?? rowNumber + 1);
      if (!Number.isSafeInteger(next) || next <= rowNumber || next > 1048576) invalid();
      rowNumber = next;
      fields = [];
    }
    if (name === 'c') {
      const letters = /^([A-Z]{1,2})\d+$/.exec(attributes.r ?? '')?.[1] ?? invalid();
      index = [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
      if (index < fields.length || index >= CSV_MAX_COLUMNS) invalid();
      type = attributes.t ?? 'n';
      text = '';
    }
    capture = name === 'v' || name === 't';
  });
  xml.on('text', (v) => {
    if (capture) text += v;
  });
  xml.on('closetag', (tag) => {
    capture = false;
    if (tag.name === 'c') {
      while (fields.length < index) fields.push('');
      let value = type === 's' ? (strings[Number(text)] ?? invalid()) : text;
      if (type === 'd' && value.endsWith('T00:00:00')) value = value.slice(0, 10);
      if (
        type === 'n' &&
        /^\d{1,7}$/.test(value) &&
        /^(txn_date|value_date)$/i.test(rows[0]?.fields[index] ?? '')
      ) {
        const serial = Number(value);
        if (serial > 60 && serial <= 2958465)
          value = new Date(Date.UTC(1899, 11, 30 + serial)).toISOString().slice(0, 10);
      }
      size += value.length;
      if (value.length > CSV_MAX_FIELD_LENGTH || size > 2 * 1024 * 1024) invalid();
      fields.push(value.trim());
    }
    if (tag.name === 'row' && fields.some(Boolean)) {
      if (rows.length > CSV_MAX_DATA_ROWS) invalid();
      while (fields.length < (rows[0]?.fields.length ?? 0)) fields.push('');
      rows.push({ fields, rowNumber, rawText: JSON.stringify(fields) });
    }
  });
  xml.write(parts.get('xl/worksheets/sheet1.xml') ?? invalid()).close();
  return rows;
}
