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

function symbolAtom(value) {
  return Buffer.concat([Buffer.from([0xf5]), Buffer.from(value + '\0', 'utf8')]);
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

function fixedVector(type, width, length, write) {
  const bytes = Buffer.alloc(width * length);
  for (let i = 0; i < length; i++) write(bytes, i * width, i);
  return Buffer.concat([listHeader(type, length), bytes]);
}

function tablePayload(names, columns) {
  return Buffer.concat([
    Buffer.from([98, 0, 99]), // table, attributes, dictionary
    symbolVector(names),
    listHeader(0, columns.length),
    ...columns,
  ]);
}

const ascii = 'quote GBPUSD 1.2700\n'.repeat(1638);
const utf8 = 'é日'.repeat(6554);
const prices = Array.from({ length: 10_000 }, (_, i) => 1.25 + i / 10_000);
const tablePrices = prices.slice(0, 4096);
const currencies = ['GBP', 'EUR', 'USD', 'JPY'];
const symbols = tablePrices.map((_, i) => currencies[i % currencies.length]);
const qEpoch = Date.UTC(2000, 0, 1);
const msPerDay = 86_400_000;
const longBase = 3_000_000_000;
const timestampBase = 820_000_000_000;
const table = tablePayload(['sym', 'price'], [
  symbolVector(symbols),
  numbers(tablePrices, false),
]);
const widerTable = tablePayload(['sym', 'price', 'size', 'time', 'active'], [
  symbolVector(symbols),
  numbers(tablePrices, false),
  fixedVector(7, 8, tablePrices.length, (b, p, i) => b.writeBigInt64LE(BigInt(longBase + i), p)),
  fixedVector(12, 8, tablePrices.length, (b, p, i) => b.writeBigInt64LE(BigInt(timestampBase + i) * 1_000_000n, p)),
  fixedVector(1, 1, tablePrices.length, (b, p, i) => { b[p] = i % 2; }),
]);
const keyedTable = Buffer.concat([
  Buffer.from([99]),
  tablePayload(['id'], [fixedVector(6, 4, symbols.length, (b, p, i) => b.writeInt32LE(i, p))]),
  table,
]);
const compressed = readFileSync(new URL('../test/fixtures/compressed-chars.ipc', import.meta.url));

const vectorLength = prices.length;

function fixedVectorCase(name, type, width, write, value) {
  return {
    name: `q ${name} vector (10k)`,
    frame: ipcFrame(fixedVector(type, width, vectorLength, write)),
    expected: Array.from({ length: vectorLength }, (_, i) => value(i)),
  };
}

function symbolVectorCase(name, value) {
  const expected = Array.from({ length: vectorLength }, (_, i) => value(i));
  return { name: `q symbol vector (${name}, 10k)`, frame: ipcFrame(symbolVector(expected)), expected };
}

const longValue = i => i % 2 ? -(longBase + i) : longBase + i;
const shortValue = i => i % 2 ? -i : i;
const dateTimeValue = i => new Date(qEpoch + i);

const numberVectors = [
  fixedVectorCase('boolean', 1, 1, (b, p, i) => { b[p] = i % 2; }, i => i % 2 === 1),
  fixedVectorCase('byte', 4, 1, (b, p, i) => { b[p] = i % 256; }, i => i % 256),
  fixedVectorCase('short', 5, 2, (b, p, i) => b.writeInt16LE(shortValue(i), p), shortValue),
  fixedVectorCase('int', 6, 4, (b, p, i) => b.writeInt32LE(i - 5_000, p), i => i - 5_000),
  fixedVectorCase('long', 7, 8, (b, p, i) => b.writeBigInt64LE(BigInt(longValue(i)), p), longValue),
  fixedVectorCase('real', 8, 4, (b, p, i) => b.writeFloatLE(prices[i], p), i => Math.fround(prices[i])),
];

const temporalVectors = [
  fixedVectorCase('timestamp', 12, 8,
    (b, p, i) => b.writeBigInt64LE(BigInt(timestampBase + i) * 1_000_000n, p),
    i => new Date(qEpoch + timestampBase + i)),
  fixedVectorCase('month', 13, 4, (b, p, i) => b.writeInt32LE(i - 5_000, p),
    i => new Date(Date.UTC(2000, i - 5_000, 1))),
  fixedVectorCase('date', 14, 4, (b, p, i) => b.writeInt32LE(i - 5_000, p),
    i => new Date(qEpoch + (i - 5_000) * msPerDay)),
  fixedVectorCase('datetime', 15, 8, (b, p, i) => b.writeDoubleLE(i / msPerDay, p), dateTimeValue),
  fixedVectorCase('timespan', 16, 8, (b, p, i) => b.writeBigInt64LE(BigInt(i - 5_000) * 1_000_000n, p),
    i => new Date(qEpoch + i - 5_000)),
  fixedVectorCase('minute', 17, 4, (b, p, i) => b.writeInt32LE(i % 1_440, p),
    i => new Date(qEpoch + (i % 1_440) * 60_000)),
  fixedVectorCase('second', 18, 4, (b, p, i) => b.writeInt32LE(i, p), i => new Date(qEpoch + i * 1_000)),
  fixedVectorCase('time', 19, 4, (b, p, i) => b.writeInt32LE(i, p), dateTimeValue),
];

const guidVector = fixedVectorCase('GUID', 2, 16,
  (b, p, i) => {
    b.writeBigUInt64BE(0x0011223344556677n, p);
    b.writeBigUInt64BE(0x8899aabbccdd0000n + BigInt(i), p + 8);
  },
  i => `00112233-4455-6677-8899-aabbccdd${i.toString(16).padStart(4, '0')}`);

const mixedValues = tablePrices.map((price, i) => ({ sym: '`' + symbols[i], price, active: i % 2 === 1 }));
const recordKeys = ['sym', 'price', 'active'];
const recordHeader = Buffer.concat([
  Buffer.from([99]), // dictionary
  listHeader(0, recordKeys.length),
  ...recordKeys.map(symbolAtom),
  listHeader(0, recordKeys.length),
]);
const mixedPayload = Buffer.concat([
  listHeader(0, mixedValues.length),
  ...mixedValues.map(({ sym, price, active }) => {
    const tail = Buffer.alloc(11);
    tail[0] = 0xf7; // float atom
    tail.writeDoubleLE(price, 1);
    tail[9] = 0xff; // boolean atom
    tail[10] = Number(active);
    return Buffer.concat([recordHeader, symbolAtom(sym.slice(1)), tail]);
  }),
]);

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
    name: 'short symbol atom',
    input: '`GBP',
    expected: 'GBP',
    frame: ipcFrame(Buffer.from('f547425000', 'hex')),
    batchSize: 128,
  },
  {
    name: 'datetime atom',
    input: new Date(2000, 0, 1, 12),
    expected: new Date(qEpoch + msPerDay / 2),
    frame: ipcFrame(Buffer.from('f1000000000000e03f', 'hex')),
    batchSize: 128,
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
  ...numberVectors,
  ...temporalVectors,
  guidVector,
  symbolVectorCase('short repeated ASCII', i => currencies[i % currencies.length]),
  symbolVectorCase('distinct ASCII', i => `instrument-${i.toString().padStart(5, '0')}`),
  symbolVectorCase('UTF-8', i => `銘柄-${i % 1_000}`),
  {
    name: 'q table (4096 rows)',
    frame: ipcFrame(table),
    expected: symbols.map((sym, i) => ({ sym, price: tablePrices[i] })),
  },
  {
    name: 'q mixed table (4096 rows, 5 columns)',
    frame: ipcFrame(widerTable),
    expected: symbols.map((sym, i) => ({
      sym,
      price: tablePrices[i],
      size: longBase + i,
      time: new Date(qEpoch + timestampBase + i),
      active: i % 2 === 1,
    })),
  },
  {
    name: 'q keyed table (4096 rows)',
    frame: ipcFrame(keyedTable),
    expected: [symbols.map((_, id) => ({ id })), symbols.map((sym, i) => ({ sym, price: tablePrices[i] }))],
  },
  {
    name: 'general list (4096 records)',
    input: mixedValues,
    frame: ipcFrame(mixedPayload),
    expected: mixedValues.map(({ sym, price, active }) => ({ sym: sym.slice(1), price, active })),
  },
  {
    name: 'compressed char vector (4 KiB expanded)',
    frame: Uint8Array.from(compressed).buffer,
    expected: 'ABCD'.repeat(1024),
  },
];
