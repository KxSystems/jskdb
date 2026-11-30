import { readFileSync } from 'node:fs';

function ipcFrame(payload) {
  const frame = new ArrayBuffer(8 + payload.length);
  const header = new DataView(frame);
  header.setUint8(0, 1); // little endian
  header.setUint32(4, frame.byteLength, true);
  new Uint8Array(frame).set(payload, 8);
  return frame;
}

function listHeader(type, length) {
  const header = Buffer.alloc(6);
  header[0] = type;
  header.writeUInt32LE(length, 2);
  return header;
}

function charVector(text) {
  const bytes = Buffer.from(text, 'utf8');
  return Buffer.concat([listHeader(10, bytes.length), bytes]);
}

function symbolVector(symbols) {
  const bytes = Buffer.from(symbols.join('\0') + '\0', 'utf8');
  return Buffer.concat([listHeader(11, symbols.length), bytes]);
}

function numbers(values, generalList) {
  const width = generalList ? 9 : 8;
  const bytes = Buffer.alloc(values.length * width);
  for (let i = 0; i < values.length; i++) {
    const offset = i * width;
    if (generalList) bytes[offset] = 0xf7; // q float atom
    bytes.writeDoubleLE(values[i], offset + width - 8);
  }
  return Buffer.concat([listHeader(generalList ? 0 : 9, values.length), bytes]);
}

const ascii = 'quote GBPUSD 1.2700\n'.repeat(1638);
const utf8 = 'é日'.repeat(6554);
const prices = Array.from({ length: 10_000 }, (_, i) => 1.25 + i / 10_000);
const tablePrices = prices.slice(0, 4096);
const currencies = ['GBP', 'EUR', 'USD', 'JPY'];
const symbols = tablePrices.map((_, i) => currencies[i % currencies.length]);
const table = Buffer.concat([
  Buffer.from([98, 0, 99]), // table, attributes, dictionary
  symbolVector(['sym', 'price']),
  listHeader(0, 2), // list of two columns
  symbolVector(symbols),
  numbers(tablePrices, false),
]);
const compressed = readFileSync(new URL('../test/fixtures/compressed-chars.ipc', import.meta.url));

// Build decoder inputs independently of the codec, so every revision reads the same bytes.
export const datasets = [
  {
    name: 'float atom',
    input: 42,
    frame: ipcFrame(Buffer.from('f70000000000004540', 'hex')),
    batchSize: 128,
  },
  {
    name: 'small dictionary',
    input: { sym: '`IBM', active: true },
    expected: { sym: 'IBM', active: true },
    frame: ipcFrame(Buffer.from('63000002000000f573796d00f561637469766500000002000000f549424d00ff01', 'hex')),
    batchSize: 32,
  },
  {
    name: 'ASCII char vector',
    input: ascii,
    frame: ipcFrame(charVector(ascii)),
  },
  {
    name: 'UTF-8 char vector',
    input: utf8,
    frame: ipcFrame(charVector(utf8)),
  },
  {
    name: 'general list (10k numbers)',
    input: prices,
    frame: ipcFrame(numbers(prices, true)),
  },
  {
    name: 'q float vector (10k)',
    frame: ipcFrame(numbers(prices, false)),
    expected: prices,
  },
  {
    name: 'q table (4096 rows)',
    frame: ipcFrame(table),
    expected: symbols.map((sym, i) => ({ sym, price: tablePrices[i] })),
  },
  {
    name: 'compressed char vector (4 KiB expanded)',
    frame: Uint8Array.from(compressed).buffer,
    expected: 'ABCD'.repeat(1024),
  },
];
