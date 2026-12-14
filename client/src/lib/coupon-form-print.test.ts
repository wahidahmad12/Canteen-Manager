import { strict as assert } from "node:assert";
import { test } from "node:test";
import { couponFormPrintHtml, isCouponFormPrint } from "./coupon-form-print";

test("uses the coupon layout only for the two 3B coupon forms", () => {
  assert.equal(isCouponFormPrint("3B Advanced composites Private Limited", "Employee Coupon"), true);
  assert.equal(isCouponFormPrint("3B Advanced composites Private Limited", "  Contractor   Coupon "), true);
  assert.equal(isCouponFormPrint("3B Advanced composites Private Limited", "Lunch"), false);
  assert.equal(isCouponFormPrint("Another Client", "Employee Coupon"), false);
});

test("prints serials, quantities, actual amounts and signature in the requested layout", () => {
  const html = couponFormPrintHtml("3B — Employee Coupon — November 2026", [
    { label: "Coupon Amount ₹65", rate: 65, totalAmount: 130 },
    { label: "Tea", rate: 12, totalAmount: 36 },
  ], [
    { date: "01-11-2026", day: "Sun", quantities: [2, ""] },
    { date: "02-11-2026", day: "Mon", quantities: ["", 3] },
  ], 166);

  assert.match(html, /size: A4 portrait/);
  assert.match(html, /<th>Sl No<\/th><th>Date<\/th><th>Day<\/th>/);
  assert.match(html, /Coupon Amount ₹65<div class="rate">₹ 65<\/div>/);
  assert.match(html, /<tr><td>1<\/td><td class="date">01-11-2026<\/td><td>Sun<\/td><td>2<\/td><td><\/td><\/tr>/);
  assert.match(html, /<td colspan="3" class="total-label">Total Amount<\/td><td>130<\/td><td>36<\/td>/);
  assert.match(html, /class="grand-value">166<\/td>/);
  assert.match(html, /Authorised Signature for/);
});

test("escapes user-supplied title and field labels", () => {
  const html = couponFormPrintHtml("<3B & Co>", [{ label: "<Tea>", rate: 12, totalAmount: 0 }], [], 0);
  assert.match(html, /&lt;3B &amp; Co&gt;/);
  assert.match(html, /&lt;Tea&gt;/);
});
