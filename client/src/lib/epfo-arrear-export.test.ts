import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildEpfoArrearFilename, buildEpfoArrearText, EPFO_ARREAR_MAX_FILE_BYTES, splitEpfoArrearText } from "./epfo-arrear-export";

test("exports the eight EPFO arrear fields separated by #~#", () => {
    const text = buildEpfoArrearText([
      {
        uan: "100257274743",
        memberName: "NITESH KR",
        epfWages: 15000,
        epsWages: 15000,
        edliWages: 15000,
        epfContri: 1800,
        epsContri: 1250,
        epfEpsDiff: 550,
      },
    ]);

    assert.equal(text,
      "100257274743#~#NITESH KR#~#15000#~#15000#~#15000#~#1800#~#1250#~#550"
    );
});

test("joins employee rows with newline and trims identifiers and names", () => {
    const text = buildEpfoArrearText([
      {
        uan: " 100427601130 ",
        memberName: " PGH ",
        epfWages: 10000,
        epsWages: 10000,
        edliWages: 10000,
        epfContri: 1200,
        epsContri: 833,
        epfEpsDiff: 367,
      },
      {
        uan: "100427601131",
        memberName: "TEST",
        epfWages: 0,
        epsWages: 0,
        edliWages: 0,
        epfContri: 0,
        epsContri: 0,
        epfEpsDiff: 0,
      },
    ]);

    assert.equal(text.split("\n").length, 2);
    assert.ok(text.startsWith("100427601130#~#PGH#~#"));
});

test("rejects malformed or invalid values instead of generating an invalid file", () => {
  const row = {
    uan: "100427601130", memberName: "PGH",
    epfWages: 10000, epsWages: 10000, edliWages: 10000,
    epfContri: 1200, epsContri: 833, epfEpsDiff: 367,
  };
  assert.throws(() => buildEpfoArrearText([{ ...row, memberName: "A#~#B" }]), /invalid UAN or member name/);
  assert.throws(() => buildEpfoArrearText([{ ...row, uan: "123" }]), /invalid UAN or member name/);
  assert.throws(() => buildEpfoArrearText([{ ...row, epfWages: NaN }]), /invalid wage or contribution/);
});

test("keeps records together and enforces the 8 MB UTF-8 byte limit", () => {
  const almostFull = "a".repeat(EPFO_ARREAR_MAX_FILE_BYTES - 2);
  const exactLimit = `${almostFull}\nb`;
  assert.deepEqual(splitEpfoArrearText(exactLimit), [exactLimit]);

  const text = `${almostFull}\né\nlast`;
  const files = splitEpfoArrearText(text);
  assert.deepEqual(files, [almostFull, "é\nlast"]);
  assert.ok(files.every(file => new TextEncoder().encode(file).byteLength <= EPFO_ARREAR_MAX_FILE_BYTES));
  assert.equal(files.join("\n"), text);
  assert.throws(() => splitEpfoArrearText("é".repeat(EPFO_ARREAR_MAX_FILE_BYTES / 2 + 1)), /exceeds the 8 MB/);
});

test("generates distinct alphanumeric names within 32 characters including the extension", () => {
  const client = "Very long client name & branch / 12345678901234567890";
  const names = [1, 2, 10].map(part => buildEpfoArrearFilename(client, 2, 2026, part, 10));
  assert.equal(new Set(names).size, names.length);
  for (const name of names) {
    assert.match(name, /^[A-Za-z0-9]+\.txt$/);
    assert.ok(name.length <= 32);
  }
  assert.match(buildEpfoArrearFilename("!@#", 2, 2026, 1, 1), /^[A-Za-z0-9]+\.txt$/);
});
