# SmartStock

SmartStock is a React and Vite restaurant inventory demo. It starts with six sample products, 105 units, a low stock threshold of 10 and 50 recorded sales. Each page load restores those values. All state lives in memory. Use sample data only.

## Run locally

Use Node.js 24 LTS and npm. From the repository root, run the following commands and open the local URL Vite prints.

```sh
npm ci
npm run dev
```

## Inventory rules

- Use **+ Add New Product** to open the form. Names must contain a non-space character. Products with identical names have separate IDs.
- Enter stock and thresholds as decimal digits from 0 through 9007199254740991. Invalid threshold text leaves the last valid threshold active. Leaving the field restores that value.
- **Use 1** and **Restock +1** stop at the quantity limits. **Edit** changes a single product.
- Low Stock includes quantities equal to the threshold. At zero, only empty products qualify. Search ignores case and combines with the selected stock filter.
- Dashboard counts and totals cover the full inventory, including hidden rows. **Record 1 Sale** increments the independent sales counter.

## Verification

Run each command from the project root.

```sh
npm test
npm run lint
npm run build
npm run preview
```

The Node test suite exercises the inventory logic in `src/inventory.js`. ESLint checks source quality. Vite builds into `dist/` and preview serves that build locally.

For a browser smoke test, select Low Stock and use one Original Fillet unit. Confirm 104 total units, then restock to 105. Add a zero-stock item and set the threshold to zero. Only the new item should appear. Edit its stock to 2 and confirm the row disappears and the total reaches 107. Record a sale and verify sales reach 51 with inventory unchanged. Reload to restore the sample data.

## Project milestones

- **Phase 2 - Inventory stabilisation (complete).** CEO acceptance passed. [PR #1](https://github.com/rajithabuilds/project_01_smartstock/pull/1) merged into main at 102fd59. All seven scoped fixes, regression tests and setup documentation delivered.
- **Phase 3 - Local inventory persistence (planning).** Architecture, API, schema and installation approval pending. The current build remains in memory. Sales deductions, ingredient management and authentication implementation are outside this milestone. Use synthetic data only.
