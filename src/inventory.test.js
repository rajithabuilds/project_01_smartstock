import test from "node:test";
import assert from "node:assert/strict";
import {
  addProduct, adjustStock, editProduct, initialProducts, inventoryView, parseQuantity
} from "./inventory.js";

const max = Number.MAX_SAFE_INTEGER;

test("stock and threshold accept only safe unsigned decimal integers", () => {
  for (const text of ["", " ", " 2", "-1", "1.2", "1e3", "0x10", "NaN", "Infinity", String(max + 1)]) {
    assert.equal(parseQuantity(text), null, text);
  }
  for (const text of ["0", "001", "12", String(max)]) {
    assert.equal(parseQuantity(text), Number(text));
  }
});

test("global totals follow use, restock, add and edit with all rows hidden", () => {
  const total = items => inventoryView(items, 10, "missing", "low").totalStock;
  let items = initialProducts;
  assert.equal(items[0].name, "Original Chicken");
  assert.equal(total(items), "105");
  items = adjustStock(items, 1, -1);
  assert.equal(total(items), "104");
  items = adjustStock(items, 1, 1);
  assert.equal(total(items), "105");
  items = addProduct(items, "Sample", 4);
  assert.equal(total(items), "109");
  items = editProduct(items, 1, "Updated", 0);
  assert.equal(total(items), "79");
  assert.equal(items[0].name, "Updated");
  assert.equal(total(initialProducts), "105");
});

test("threshold is inclusive and independent of search and filter", () => {
  const items = addProduct(initialProducts, "Empty", 0);
  const low = inventoryView(items, 10, "FILLET", "low");
  assert.equal(low.lowStockItems, 2);
  assert.deepEqual(low.visibleProducts.map(item => item.id), [6]);
  assert.equal(inventoryView(items, 10, "", "in-stock").visibleProducts.length, 5);
  assert.equal(inventoryView(items, 0, "", "low").lowStockItems, 1);
  assert.equal(inventoryView(items, 0, "", "in-stock").visibleProducts.length, 6);
});

test("adjustments stop at both limits and totals retain precision", () => {
  const items = addProduct(addProduct([], "A", max), "B", 0);
  assert.deepEqual(adjustStock(items, 1, 1), items);
  assert.deepEqual(adjustStock(items, 2, -1), items);
  assert.equal(inventoryView(editProduct(items, 2, "B", 2), 0, "", "all").totalStock, "9007199254740993");
});

test("rapid duplicate names retain independent identities", () => {
  let items = initialProducts;
  for (let i = 0; i < 100; i++) items = addProduct(items, "Same", 0);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  const updated = adjustStock(items, items.at(-1).id, 1);
  assert.equal(updated.at(-1).stock, 1);
  assert.deepEqual(updated.slice(0, -1), items.slice(0, -1));
});
