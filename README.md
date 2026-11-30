# jskdb

[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=KxSystems_jskdb&metric=coverage)](https://sonarcloud.io/dashboard?id=KxSystems_jskdb) <a href="https://sonarcloud.io/dashboard?id=KxSystems_jskdb"><img src="https://sonarcloud.io/images/project_badges/sonarcloud-white.svg" width="125"></a>

Serializes JavaScript values to kdb+ IPC bytes and deserializes kdb+ IPC bytes to JavaScript values. Use it with kdb+ WebSocket messages or with IPC frames produced by q's `-8!`. The application manages connections and message handling.

## Install

Use Node.js **22.12 or later**. CI covers Node.js 22, 24, and 26. The package has no runtime dependencies. A q process is needed only for examples or applications that connect to kdb+.

From this repository, run `npm pack`. In your application, install the resulting archive. An archive is also available as an Actions artifact after a successful GitHub Release build.

```sh
npm install /path/to/kdb-js-0.1.0.tgz
```

```js
// ES modules
import { serialize, deserialize } from 'kdb-js';

const frame = serialize({ sym: '`GBP', size: 42, active: true });
console.log(deserialize(frame));
// { sym: 'GBP', size: 42, active: true }
```

For CommonJS, use `const { serialize, deserialize } = require('kdb-js');`. In a browser, serve `c.js` from your application and load it with `<script src="./c.js"></script>`. Load it before any script that calls the global `serialize` and `deserialize` functions.

## API

| Function | Input | Output |
| --- | --- | --- |
| `serialize(value)` | A supported JavaScript value | An `ArrayBuffer` containing one uncompressed, little-endian IPC frame with an eight-byte header and async message type |
| `deserialize(frame)` | One complete little-endian IPC frame in an `ArrayBuffer`, `Uint8Array`, or Node.js `Buffer` | A JavaScript value. Standard kdb+ IPC compression is supported on input. |

Pass binary data from a trusted source. The original codec assumes well-formed frames and a little-endian host. It has no streaming parser or separate handling for IPC error messages. WebSocket compression, when negotiated, is handled by the WebSocket implementation.

## WebSocket example

In a local q session, install a handler that decodes the incoming value and sends its binary encoding back. Then open port 5000.

```q
.z.ws:{neg[.z.w] -8!(-9!x);}
\p 5000
```

After installing the package, save the client as `echo.mjs` and run `node echo.mjs`. Node.js provides the `WebSocket` API used here. For a browser page, load `c.js` with the script tag shown above, omit the import, and remove the line that sets `process.exitCode`.

```js
import { serialize, deserialize } from 'kdb-js';

const websocket = new WebSocket('ws://127.0.0.1:5000/');
websocket.binaryType = 'arraybuffer';

websocket.addEventListener('open', () => {
  websocket.send(serialize({ sym: '`GBP', size: 42 }));
});

websocket.addEventListener('message', (event) => {
  try {
    console.log(deserialize(event.data)); // { sym: 'GBP', size: 42 }
  } finally {
    websocket.close();
  }
}, { once: true });

websocket.addEventListener('error', (event) => {
  console.error('WebSocket error', event.error ?? event.message ?? '');
  process.exitCode = 1;
});
```

For q-side details, see [kdb+ WebSockets](https://code.kx.com/q/kb/websockets/) and [IPC serialization](https://code.kx.com/q/basics/internal/#serialization).

## Type mappings

### JavaScript to q

| JavaScript value | q type or representation |
| --- | --- |
| `boolean` | Boolean atom (`-1h`) |
| `number` | Float atom (`-9h`), including whole numbers and IEEE-754 NaN and infinities |
| String beginning with a backtick, such as `` "`GBP" `` | Symbol atom (`-11h`), with the leading backtick removed |
| Other string | UTF-8 char vector (`10h`), including the empty string |
| `Date` | Datetime atom (`-15h`), using local calendar and clock fields |
| `null` | Generic null (`::`) |
| Dense array | General list (`0h`), including arrays of a single JavaScript type |
| Plain object | Dictionary (`99h`), with general lists of symbol keys and encoded values |

Use plain data objects with own enumerable string keys. Symbols and dictionary keys must avoid embedded NULs. The codec has no dedicated encoding for `BigInt`, typed arrays, `Map`, GUIDs, or q tables. `undefined` and sparse arrays cause a serialization error.

### q to JavaScript

| q type or representation | JavaScript value |
| --- | --- |
| Boolean | `boolean` |
| GUID | Lowercase hyphenated string |
| Byte, short, int, long, real, float | `number`. Short and int nulls become `NaN`, and their infinity sentinels become `±Infinity`. |
| Char atom | Single JavaScript character. ASCII char atoms are supported. |
| Char vector | UTF-8 string |
| Symbol | String without a backtick |
| General list or supported typed vector other than a char vector | Array, with elements converted using their atom mappings |
| Timestamp, month, date, datetime | `Date` using the UTC q epoch |
| Timespan, minute, second, time | `Date` with the duration added to the UTC q epoch of 2000-01-01 |
| Dictionary | Plain object with keys converted to property names |
| Table | Array of row objects |
| Keyed table | Two-element array `[keyRows, valueRows]` |
| Generic null | `null` |
| Functions | Lambda body or the string `"func"`, depending on the q function type |

The mapping is lossy. A q long can lose precision outside JavaScript's safe integer range, and long null/infinity sentinels become ordinary numbers. JavaScript dates have millisecond resolution, so timestamps and timespans lose sub-millisecond data. A JavaScript date serialized and then deserialized can shift by its original local UTC offset. The legacy text decoder supports UTF-8 through three-byte sequences. Supplementary characters such as emoji may be written, but do not round-trip through that decoder. See [q data types](https://code.kx.com/q/basics/datatypes/).

## Develop and test

```sh
npm ci
npm run build          # syntax-check c.js
npm test               # run node:test
npm run test:coverage  # write a console summary and LCOV/HTML reports
npm pack               # build and create the npm archive
```

The tests run without q, a network connection, or a browser. They include exact IPC byte checks, round trips, a classic browser script test, and reference fixtures generated independently with KX's Java API. After a coverage run, open `coverage/lcov-report/index.html` for the HTML report. The LCOV file is `coverage/lcov.info`.

## Benchmark codec changes

Run `npm ci` and then `npm run bench`. The [Tinybench](https://github.com/tinylibs/tinybench) suite measures `serialize` and `deserialize` separately. Both directions cover float, symbol and datetime atoms, ASCII and UTF-8 text, a small dictionary and general lists of numbers and records. Deserialization also covers homogeneous q vectors, simple and keyed tables, and a compressed IPC frame. Symbol vector cases exercise repeated short ASCII, distinct longer ASCII and UTF-8 values.

Input construction, warmup, and result checks are outside the timed measurements. Deserialization uses the same prebuilt `ArrayBuffer` frames for every revision. Small cases time batches of calls to reduce timer overhead. The table reports mean nanoseconds and operations per second per codec call. The sample count is the number of timed batches.

From your candidate checkout, compare against a baseline commit using the same benchmark runner. This example uses `main` branch as the baseline. Creates a sibling directory containing the commit your local `main` branch currently points to. `--detach` pins the new checkout to that commit, so it stays there if main moves. Your current checkout and any uncommitted edits stay in place.
```sh
git worktree add --detach ../kdb-js-baseline main
```
Runs `bench/codec.mjs` from your current checkout, loading serialize and deserialize from the baseline copy of `c.js`. The standalone `--` tells npm to pass `--codec` and its value to the benchmark script.
```sh
npm run bench -- --codec ../kdb-js-baseline/c.js
```
Runs the same script with the same inputs, this time loading `c.js` from your current checkout, including any uncommitted edits.
```sh
npm run bench
```

Use `--filter` to focus on one kind of input or operation, and `--time` to increase the measurement duration per case. For example, to collect JSON for only the serialize cases:

```sh
npm run --silent bench -- --filter '^serialize:' --time 2000 --json > candidate.json
```

Run the baseline and candidate several times on the same machine with the same Node.js version and options. Alternate the run order and compare the median of the reported ns/op for each case. Lower ns/op is faster. A difference that varies across runs can come from JIT compilation, garbage collection, or system load.

The following is an example of running the baseline, then running an altered version, before running a comparison to present how much an improvement was achieved.

```sh
npm run --silent bench -- --codec ../kdb-js-baseline/c.js --time 2000 --json > baseline.json
npm run --silent bench --  --time 2000 --json > candidate.json
npm run --silent bench:compare -- baseline.json candidate.json
```

## GitHub Actions and SonarQube Cloud

CI builds and tests pull requests targeting `main`, pushes to `main` (including merges), published GitHub Releases, and manual runs. The Node.js 24 job uploads the `coverage` artifact. The workflow checks that `npm pack` succeeds after the matrix passes. Published releases also have an `npm-package` workflow artifact containing the installable tarball.

To enable SonarQube Cloud for the new repository, import the GitHub repository into SonarQube Cloud, turn off **Automatic Analysis**, and add these settings under **Settings → Secrets and variables → Actions**.

| GitHub setting | Value |
| --- | --- |
| Variable `SONAR_ORGANIZATION` | SonarQube Cloud organization key |
| Variable `SONAR_PROJECT_KEY` | SonarQube Cloud project key |
| Secret `SONAR_TOKEN` | Token with Execute Analysis permission for the project |
| Optional variable `SONAR_REGION` | `us` or `au` for those instances. Leave empty for Europe. |

When configured, the Node.js 24 job sends coverage and analysis for `main` and same-repository pull requests other than Dependabot runs. Fork pull requests still build, test, and generate coverage without repository secrets. Release tags generate their own coverage and package artifacts while SonarQube Cloud tracks branches and pull requests. See [SonarQube Cloud's JavaScript coverage setup](https://docs.sonarsource.com/sonarqube-cloud/enriching/test-coverage/javascript-typescript-test-coverage/).

## Version and release

`package.json` holds the JavaScript package version, independent of the kdb+ server version. `npm pack` uses that version in the package metadata and tarball filename. For example, the tag `v0.1.0` builds `kdb-js-0.1.0.tgz`.

For a new version, run `npm version patch --no-git-tag-version` for a patch bump, or replace `patch` with `minor`, `major`, or an explicit version. Commit both `package.json` and `package-lock.json` and merge the version bump into `main`. Tag that commit with the matching version, such as `v0.1.1`, push the tag, and publish a GitHub Release from it.

The release workflow accepts matching tags with or without a leading `v` and fails before packaging if the tag and package version differ.

## License and origin

Apache-2.0. The codec comes from [KxSystems/kdb at commit `1daebf7`](https://github.com/KxSystems/kdb/blob/1daebf73349199b1318649fc2c5656cab2b4a7f2/c/c.js). See [LICENSE](LICENSE).
