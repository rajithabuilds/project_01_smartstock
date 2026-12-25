export const initialProducts = [
  { id: 1, name: "Original Chicken", stock: 30 },
  { id: 2, name: "Wicked Wings", stock: 20 },
  { id: 3, name: "Boneless", stock: 15 },
  { id: 4, name: "Tenders", stock: 18 },
  { id: 5, name: "Zingers", stock: 12 },
  { id: 6, name: "Original Fillets", stock: 10 }
];

export function parseQuantity(text) {
  if (!/^[0-9]+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

export function inventoryView(products, threshold, search, filter) {
  // Several safe quantities can add up to more than Number.MAX_SAFE_INTEGER.
  const totalStock = products.reduce((sum, item) => sum + BigInt(item.stock), 0n);
  const query = search.toLowerCase();
  const rows = products.map(item => ({ ...item, low: item.stock <= threshold }));
  return {
    totalStock: totalStock.toString(),
    lowStockItems: rows.filter(item => item.low).length,
    visibleProducts: rows.filter(item =>
      item.name.toLowerCase().includes(query) &&
      (filter === "all" || (filter === "out" ? item.stock === 0 : filter === "low" ? item.low : !item.low))
    )
  };
}

export function adjustStock(products, id, delta) {
  return products.map(item => {
    if (item.id !== id) return item;
    const stock = item.stock + delta;
    return stock >= 0 && Number.isSafeInteger(stock) ? { ...item, stock } : item;
  });
}

// Allocate from the current state inside React's functional updater.
export function addProduct(products, name, stock) {
  const id = products.reduce((max, item) => Math.max(max, item.id), 0) + 1;
  return [...products, { id, name, stock }];
}

export function editProduct(products, id, name, stock) {
  return products.map(item => item.id === id ? { ...item, name, stock } : item);
}
