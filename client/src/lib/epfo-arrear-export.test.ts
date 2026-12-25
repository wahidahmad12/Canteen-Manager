import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildEpfoArrearText } from "./epfo-arrear-export";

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
