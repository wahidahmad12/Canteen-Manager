import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addDateEntrySignature } from "./date-entry-print";

test("adds the stamp only when requested and keeps the report content", () => {
  const report = "<html><body><table><tr><td>Client data</td></tr></table></body></html>";
  for (const mode of ["blank", "stamp", "dsc"] as const) {
    const result = addDateEntrySignature(report, mode, "/signature.png");
    assert.match(result, /<td>Client data<\/td>/);
    assert.match(result, /Authorised Signature for/);
    assert.equal(result.includes('src="/signature.png"'), mode === "stamp");
    assert.doesNotMatch(result, /Digitally signed by/);
  }
});

test("uses an existing signature footer without adding a duplicate", () => {
  const report = '<html><body><p>Data</p><footer class="signature"><div>Authorised Signature for</div></footer></body></html>';
  assert.equal(addDateEntrySignature(report, "blank", "/signature.png"), report);
  const stamped = addDateEntrySignature(report, "stamp", "/signature.png");
  assert.match(stamped, /<footer class="signature"><img src="\/signature.png"/);
  assert.equal((stamped.match(/Authorised Signature for/g) ?? []).length, 1);
});

test("rejects malformed print documents", () => {
  assert.throws(() => addDateEntrySignature("<html>Missing body</html>", "blank", "/signature.png"), /closing body/);
});
