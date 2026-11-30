const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function loadBrowserCodec(globals = {}) {
  const filename = require.resolve('kdb-js');
  const context = vm.createContext(globals);
  vm.runInContext(readFileSync(filename, 'utf8'), context, { filename });
  return context;
}

test('Node.js ES modules can import both functions by name', async () => {
  const { serialize, deserialize } = await import('kdb-js');
  assert.deepEqual(deserialize(serialize({ code: '`GBP', ok: true })), { code: 'GBP', ok: true });
});

test('a classic browser script exposes the same global functions', () => {
  const context = loadBrowserCodec({ TextEncoder, TextDecoder });
  assert.equal(context.deserialize(context.serialize('sum-demo')), 'sum-demo');
});

test('the browser UTF-8 fallback preserves the BOM and replaces lone surrogates', () => {
  const context = loadBrowserCodec();
  const text = '\uFEFFAé日😀\uD800!\uDC00';
  const expected = '\uFEFFAé日😀\uFFFD!\uFFFD';
  const frame = Buffer.from('01000000220000000a0014000000efbbbf41c3a9e697a5f09f9880efbfbd21efbfbd', 'hex');
  assert.deepEqual(Buffer.from(context.serialize(text)), frame);
  assert.equal(context.deserialize(frame), expected);
});

test('the browser UTF-8 fallback replaces invalid and incomplete sequences', () => {
  const context = loadBrowserCodec();
  // Invalid byte, interrupted two-byte sequence, ASCII, incomplete three-byte sequence.
  const frame = Buffer.from('01000000130000000a0005000000ffc241e282', 'hex');
  assert.equal(context.deserialize(frame), '\uFFFD\uFFFDA\uFFFD');
});

test('a browser TextEncoder with only encode can write a symbol', () => {
  const encoder = new TextEncoder();
  class EncodeOnlyTextEncoder {
    encode(text) {
      return encoder.encode(text);
    }
  }
  const context = loadBrowserCodec({ TextEncoder: EncodeOnlyTextEncoder, TextDecoder });
  const frame = Buffer.from('010000000c000000f5c3a900', 'hex');
  assert.deepEqual(Buffer.from(context.serialize('`é')), frame);
  assert.equal(context.deserialize(frame), 'é');
});
