import { strict as assert } from "node:assert";
import { test } from "node:test";
import { clientFormPrintHtml, clientFormPrintKind } from "./client-form-print";

test("uses the coupon layout only for the two 3B coupon forms", () => {
  assert.equal(clientFormPrintKind("3B Advanced composites Private Limited", "Employee Coupon"), "coupon");
  assert.equal(clientFormPrintKind("3B Advanced composites Private Limited", "  Contractor   Coupon "), "coupon");
  assert.equal(clientFormPrintKind("3B Advanced composites Private Limited", "Lunch"), null);
  assert.equal(clientFormPrintKind("Another Client", "Employee Coupon"), null);
});

test("prints serials, quantities, actual amounts and signature in the requested layout", () => {
  const html = clientFormPrintHtml("3B — Employee Coupon — November 2026", [
    { label: "Coupon Amount ₹65", rate: 65, totalAmount: 130 },
    { label: "Tea", rate: 12, totalAmount: 36 },
  ], [
    { date: "01-11-2026", day: "Sun", quantities: [2, ""], dayTotal: 130 },
    { date: "02-11-2026", day: "Mon", quantities: ["", 3], dayTotal: 36 },
  ], 166, "coupon");

  assert.match(html, /size: A4 portrait/);
  assert.match(html, /<th>Sl No<\/th><th>Date<\/th><th>Day<\/th>/);
  assert.match(html, /Coupon Amount ₹65<div class="rate">₹ 65<\/div>/);
  assert.match(html, /<tr><td>1<\/td><td class="date">01-11-2026<\/td><td>Sun<\/td><td>2<\/td><td><\/td><\/tr>/);
  assert.match(html, /<td colspan="3" class="total-label">Total Amount<\/td><td>130<\/td><td>36<\/td>/);
  assert.match(html, /class="grand-value">166<\/td>/);
  assert.match(html, /Authorised Signature for/);
});

test("escapes user-supplied title and field labels", () => {
  const html = clientFormPrintHtml("<3B & Co>", [{ label: "<Tea>", rate: 12, totalAmount: 0 }], [], 0, "coupon");
  assert.match(html, /&lt;3B &amp; Co&gt;/);
  assert.match(html, /&lt;Tea&gt;/);
});

test("prints the 3B midnight form with actual daily and monthly amounts", () => {
  const name = "Midnight Coffee, O.T. Milk & O.T. Snacks";
  assert.equal(clientFormPrintKind("3B Advanced composites Private Limited", name), "midnight");
  assert.equal(clientFormPrintKind("Another Client", name), null);
  const html = clientFormPrintHtml(name, [
    { label: "Night Coffee", rate: 15, totalAmount: 30 },
    { label: "O.T. Milk Coupon", rate: 20, totalAmount: 20 },
    { label: "O.T. Snacks", rate: 30, totalAmount: 0 },
  ], [
    { date: "01-11-2026", day: "Sun", quantities: [2, 1, ""], dayTotal: 50 },
    { date: "02-11-2026", day: "Mon", quantities: ["", "", ""], dayTotal: 0 },
  ], 50, "midnight");
  assert.match(html, /<th class="day-total">Day Total ₹<\/th>/);
  assert.match(html, /<td>2<\/td><td>1<\/td><td><\/td><td>50<\/td>/);
  assert.match(html, /<td colspan="3" class="total-label">Total Amount<\/td><td>30<\/td><td>20<\/td><td><\/td><td>50<\/td>/);
  assert.match(html, /class="grand-value">50<\/td>/);
});

test("prints the 3B admin lunch and breakfast form with daily and monthly totals", () => {
  const name = "Admin Lunch & Brackfast";
  assert.equal(clientFormPrintKind("3B Advanced composites Private Limited", name), "admin");
  assert.equal(clientFormPrintKind("3B Advanced composites Private Limited", "Admin Lunch & Breakfast"), "admin");
  assert.equal(clientFormPrintKind("Another Client", name), null);
  const html = clientFormPrintHtml(name, [
    { label: "Breakfast", rate: 30, totalAmount: 60 },
    { label: "Canteen Lunch", rate: 75, totalAmount: 75 },
    { label: "Special Lunch", rate: 90, totalAmount: 0 },
  ], [
    { date: "01-11-2026", day: "Sun", quantities: [2, 1, ""], dayTotal: 135 },
    { date: "02-11-2026", day: "Mon", quantities: ["", "", ""], dayTotal: 0 },
  ], 135, "admin");
  assert.match(html, /Breakfast<div class="rate">₹ 30<\/div>/);
  assert.match(html, /<th class="day-total">Day Total ₹<\/th>/);
  assert.match(html, /<td>2<\/td><td>1<\/td><td><\/td><td>135<\/td>/);
  assert.match(html, /<td colspan="3" class="total-label">Total Amount<\/td><td>60<\/td><td>75<\/td><td><\/td><td>135<\/td>/);
  assert.match(html, /<td colspan="4"><\/td><td class="grand-label" colspan="2">Grand Total<\/td><td class="grand-value">135<\/td>/);
  assert.match(html, /Authorised Signature for/);
});

test("prints 3B milk and card packets with actual quantities and amounts", () => {
  const name = "Milk & Card Packets";
  assert.equal(clientFormPrintKind("3B Advanced composites Private Limited", "  Milk & Card   Packets "), "milk");
  assert.equal(clientFormPrintKind("Another Client", name), null);
  const html = clientFormPrintHtml(name, [
    { label: "Milk (In Ltr.)", rate: 62, totalAmount: 124 },
    { label: "Card (In Kg.)", rate: 84, totalAmount: 252 },
  ], [
    { date: "01-11-2026", day: "Sun", quantities: [2, 1], dayTotal: 208 },
    { date: "02-11-2026", day: "Mon", quantities: ["", 2], dayTotal: 168 },
    { date: "03-11-2026", day: "Tue", quantities: ["", ""], dayTotal: 0 },
  ], 376, "milk");
  assert.match(html, /Milk \(In Ltr\.\)<div class="rate">₹ 62<\/div>/);
  assert.match(html, /Card \(In Kg\.\)<div class="rate">₹ 84<\/div>/);
  assert.match(html, /<th class="day-total">Day Total ₹<\/th>/);
  assert.match(html, /<tr><td>1<\/td><td class="date">01-11-2026<\/td><td>Sun<\/td><td>2<\/td><td>1<\/td><td>208<\/td><\/tr>/);
  assert.match(html, /<tr><td>2<\/td><td class="date">02-11-2026<\/td><td>Mon<\/td><td><\/td><td>2<\/td><td>168<\/td><\/tr>/);
  assert.match(html, /<td colspan="3" class="total-label">Total Amount<\/td><td>124<\/td><td>252<\/td><td>376<\/td>/);
  assert.match(html, /<tr>(?:<td><\/td>){4}<td class="grand-label">Grand Total<\/td><td class="grand-value">376<\/td><\/tr>/);
  assert.match(html, /Authorised Signature for/);
});
