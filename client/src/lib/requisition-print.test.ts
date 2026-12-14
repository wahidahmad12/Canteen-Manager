import { strict as assert } from "node:assert";
import { test } from "node:test";
import { requisitionPrintHtml } from "./requisition-print";

test("prints the selected requisition rows, total and signature in the requested layout", () => {
  const html = requisitionPrintHtml("3B — Requisition Amount — November 2026", [
    [1, "03-11-2026", "Tea", 5, 15, 75],
    [2, "03-11-2026", "Biscuits", 5, 10, 50],
  ], "125");

  assert.match(html, /size: A4 portrait/);
  assert.match(html, /background: #19365b/);
  assert.match(html, /background: #77933c/);
  assert.match(html, /<th>Sl\. No\.<\/th><th>Date of Supply<\/th><th>Particulars<\/th><th>Qty<\/th><th>Rate Per Plate<\/th><th>Total<\/th>/);
  assert.match(html, /<td>1<\/td><td>03-11-2026<\/td><td>Tea<\/td><td>5<\/td><td>15<\/td><td>75<\/td>/);
  assert.match(html, /<td>Total Amount<\/td><td>125<\/td>/);
  assert.match(html, /Authorised Signature for/);
});

test("escapes report title and row values before inserting them in print HTML", () => {
  const html = requisitionPrintHtml('Client <&> "name"', [[1, "03-11-2026", "<Tea & coffee>", 1, 5, 5]], "5");

  assert.match(html, /Client &lt;&amp;&gt; &quot;name&quot;/);
  assert.match(html, /&lt;Tea &amp; coffee&gt;/);
});
