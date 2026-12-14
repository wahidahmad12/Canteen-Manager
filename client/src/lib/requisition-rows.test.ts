import { strict as assert } from "node:assert";
import { test } from "node:test";
import { appendRequisitionRow, confirmSavedRequisitionRows, emptyRequisitionRow, removeRequisitionRow, saveRequisitionRows } from "./requisition-rows";

test("a newly added row is submitted, even before its fields are edited", async () => {
  const rows = appendRequisitionRow([{ ...emptyRequisitionRow(1), id: 5 }]);
  const requests: { method?: string; body: unknown }[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    requests.push({ method: init?.method, body: JSON.parse(String(init?.body)) });
    return Response.json({ id: 6, total: 0 });
  };
  const created: number[] = [];

  await saveRequisitionRows(rows, 7, 12, 2026, (_index, id) => created.push(id), fetcher);

  assert.deepEqual(requests, [{
    method: "POST",
    body: { month: 12, year: 2026, slNo: 2, dateOfSupply: "", particulars: "", qty: 0, ratePerPlate: 0 },
  }]);
  assert.deepEqual(created, [6]);
});

test("deleting a row preserves other unsaved changes and renumbers saved rows", async () => {
  const rows = removeRequisitionRow([
    { ...emptyRequisitionRow(1), id: 5 },
    { ...emptyRequisitionRow(2), particulars: "Lunch", qty: 3, ratePerPlate: 40, _dirty: true },
    { ...emptyRequisitionRow(3), id: 6 },
  ], 0);
  const requests: { method?: string; slNo: number; particulars: string }[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push({ method: init?.method, slNo: body.slNo, particulars: body.particulars });
    return Response.json(init?.method === "POST" ? { id: 7 } : { ok: true });
  };

  await saveRequisitionRows(rows, 7, 12, 2026, () => {}, fetcher);

  assert.deepEqual(requests, [
    { method: "POST", slNo: 1, particulars: "Lunch" },
    { method: "PUT", slNo: 2, particulars: "" },
  ]);
});

test("a partially successful save can be retried without creating the first row twice", async () => {
  let rows = appendRequisitionRow(appendRequisitionRow([]));
  const methods: string[] = [];
  let fail = true;
  const fetcher: typeof fetch = async (_url, init) => {
    const method = String(init?.method);
    methods.push(method);
    if (fail && methods.length === 2) return Response.json({ message: "Save failed" }, { status: 500 });
    return Response.json(method === "POST" ? { id: 10 } : { ok: true });
  };
  const onCreated = (index: number, id: number) => {
    rows = rows.map((row, i) => i === index ? { ...row, id } : row);
  };

  await assert.rejects(saveRequisitionRows(rows, 7, 12, 2026, onCreated, fetcher), /Save failed/);
  fail = false;
  await saveRequisitionRows(rows, 7, 12, 2026, onCreated, fetcher);

  assert.deepEqual(methods, ["POST", "POST", "PUT", "POST"]);
});

test("a success response without a created row ID is not treated as a saved row", async () => {
  const fetcher: typeof fetch = async () => Response.json({});
  await assert.rejects(
    saveRequisitionRows(appendRequisitionRow([]), 7, 12, 2026, () => {}, fetcher),
    /Could not confirm save of row 1/,
  );
});

test("a newly created row must still be present when reloaded", () => {
  assert.throws(() => confirmSavedRequisitionRows([], [10]), /could not be found/);
  assert.doesNotThrow(() => confirmSavedRequisitionRows([{ ...emptyRequisitionRow(1), id: 10 }], [10]));
});

test("an inserted row and shifted saved row retain their order after save and reload", async () => {
  const first = { ...emptyRequisitionRow(1), id: 1, particulars: "First" };
  const last = { ...emptyRequisitionRow(2), id: 2, particulars: "Last" };
  const stored = [first, last];
  const rows = [
    first,
    { ...emptyRequisitionRow(2), particulars: "Inserted", qty: 2, ratePerPlate: 25, _dirty: true },
    { ...last, slNo: 3, _dirty: true },
  ];
  const fetcher: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (init?.method === "POST") {
      stored.push({ ...body, id: 3, total: body.qty * body.ratePerPlate });
      return Response.json({ id: 3 });
    }
    const id = Number(String(url).split("/").pop());
    const index = stored.findIndex(row => row.id === id);
    stored[index] = { ...stored[index], ...body };
    return Response.json({ ok: true });
  };
  const savedIds: number[] = [2];

  await saveRequisitionRows(rows, 7, 12, 2026, (_index, id) => savedIds.push(id), fetcher);
  const reloaded = stored.sort((a, b) => a.slNo - b.slNo);

  confirmSavedRequisitionRows(reloaded, savedIds);
  assert.deepEqual(reloaded.map(row => [row.slNo, row.particulars]), [
    [1, "First"], [2, "Inserted"], [3, "Last"],
  ]);
});
