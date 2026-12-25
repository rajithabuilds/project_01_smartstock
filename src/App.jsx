import { addProduct, adjustStock, editProduct, initialProducts, inventoryView, parseQuantity } from "./inventory";
import { useState } from "react";
import "./App.css";
import DashboardCard from "./components/DashboardCard";

function App() {
  const [totalSales, setTotalSales] = useState(50);
  const [products, setProducts] = useState(initialProducts);
  const [lowStockThreshold, setLowStockThreshold] = useState(10);
  const [thresholdText, setThresholdText] = useState("10");
  const totalProducts = products.length;
  const [newProductName, setNewProductName] = useState("");
  const [newProductStock, setNewProductStock] = useState("");
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [stockFilter, setStockFilter] = useState("all");
  const [editingProductId, setEditingProductId] = useState(null);
  const [editedProductName, setEditedProductName] = useState("");
  const [editedProductStock, setEditedProductStock] = useState("");

  const { totalStock, lowStockItems, visibleProducts } =
    inventoryView(products, lowStockThreshold, searchTerm, stockFilter);

  function changeThreshold(event) {
    const text = event.target.value;
    setThresholdText(text);
    const value = parseQuantity(text);
    if (value !== null) setLowStockThreshold(value);
  }

  function handleEditProduct(product) {
    setEditingProductId(product.id);
    setEditedProductName(product.name);
    setEditedProductStock(String(product.stock));
  }
  function handleSaveEdit() {
    if (editedProductName.trim() === "") {
      alert("Please enter a product name");
      return;
    }

    const stock = parseQuantity(editedProductStock);
    if (stock === null) {
      alert("Please enter a valid stock quantity");
      return;
    }

    setProducts(items => editProduct(items, editingProductId, editedProductName.trim(), stock));

    setEditingProductId(null);
    setEditedProductName("");
    setEditedProductStock("");
  }
  function handleAddProduct() {
    if (newProductName.trim() === "") {
      alert("Please enter a product name");
      setNewProductName("");
      setNewProductStock("");
      return;
    }

    const stock = parseQuantity(newProductStock);
    if (stock === null) {
      alert("Please enter a valid stock quantity");
      return;
    }

    setProducts(previous => addProduct(previous, newProductName.trim(), stock));
    setNewProductName("");
    setNewProductStock("");
    setShowAddProduct(false);
  }

  return (
    <div className="container">
      <header className="header">
        <h1>SmartStock</h1>
        <p>Restaurant Inventory Management</p>
      </header>

      <section className="dashboard">
        <DashboardCard
          title="Total Stock"
          value={totalStock}
          description="Units available"
        />

        <DashboardCard
          title="Total Products"
          value={totalProducts}
          description="Active products"
        />

        <DashboardCard
          title="Total Sales"
          value={totalSales}
          description="Units sold today"
        />

        <DashboardCard
          title="Low Stock Items"
          value={lowStockItems}
          description="Products need attention"
        />
      </section>

      <button onClick={() => setTotalSales(totalSales + 1)}>
        Record 1 Sale
      </button>
      <button
        className="add-product-btn"
        onClick={() => setShowAddProduct(true)}
      >
        + Add New Product
      </button>
      <div className="threshold-setting">
        <label htmlFor="threshold">Low Stock Threshold:</label>
        <input
          id="threshold"
          type="text"
          inputMode="numeric"
          value={thresholdText}
          onChange={changeThreshold}
          aria-invalid={parseQuantity(thresholdText) === null}
          onBlur={() => setThresholdText(String(lowStockThreshold))}
        />
        {parseQuantity(thresholdText) === null && (
          <span role="alert">Enter a whole number from 0 to {Number.MAX_SAFE_INTEGER}. Current threshold is {lowStockThreshold}.</span>
        )}
      </div>

      {showAddProduct && (
        <div className="modal-overlay"
          onClick={() => setShowAddProduct(false)}
        >
          <div className="modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <h2>Add New Product</h2>

              <button
                className="close-modal-btn"
                onClick={() => setShowAddProduct(false)}
              >
                &times;
              </button>
            </div>
            <input
              type="text"
              placeholder="Enter product name"
              value={newProductName}
              onChange={(event) => setNewProductName(event.target.value)}
            />

            <input
              type="text"
              inputMode="numeric"
              placeholder="Enter initial stock"
              value={newProductStock}
              onChange={(event) => setNewProductStock(event.target.value)}
            />

            <div className="modal-actions">
              <button onClick={handleAddProduct}>
                Add Product
              </button>
            </div>
          </div>
        </div>
      )}

      {editingProductId !== null && (
        <div
          className="modal-overlay"
          onClick={() => setEditingProductId(null)}
        >
          <div
            className="modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <h2>Edit Product</h2>

              <button
                className="close-modal-btn"
                onClick={() => setEditingProductId(null)}
              >
                &times;
              </button>
            </div>

            <input
              type="text"
              placeholder="Product name"
              value={editedProductName}
              onChange={(event) =>
                setEditedProductName(event.target.value)
              }
            />

            <input
              type="text"
              inputMode="numeric"
              placeholder="Stock quantity"
              value={editedProductStock}
              onChange={(event) =>
                setEditedProductStock(event.target.value)
              }
            />

            <div className="modal-actions">
              <button onClick={handleSaveEdit}>
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
      <input
        type="text"
        placeholder="Search products..."
        value={searchTerm}
        onChange={(event) => setSearchTerm(event.target.value)}
      />

      <select
        value={stockFilter}
        onChange={(event) => setStockFilter(event.target.value)}
      >
        <option value="all">All Products</option>
        <option value="low">Low Stock</option>
        <option value="in-stock">In Stock</option>
      </select>

      <section className="inventory-section">
        <div className="section-header">
          <h2>Product Inventory</h2>
          <p>Monitor your restaurant stock levels</p>
        </div>

        <div className="inventory-table">
          <div className="inventory-row inventory-heading">
            <span>Product Name</span>
            <span>Available Stock</span>
            <span>Status</span>
            <span>Actions</span>
          </div>

          {visibleProducts
            .map(product => (
              <div className="inventory-row" key={product.id}>
                <span className="product-name">{product.name}</span>

                <span className="stock-value">
                  {product.stock} units
                </span>

                <span className={
                  product.low ? "stock-low" : "stock-good"
                }>
                  {product.low ? "Low Stock" : "In Stock"}
                </span>

                <div className="action-buttons">
                  <button
                    className="use-stock-btn"
                    onClick={() => setProducts(items => adjustStock(items, product.id, -1))}
                    disabled={product.stock === 0}
                  >
                    Use 1
                  </button>

                  <button
                    className="restock-btn"
                    onClick={() => setProducts(items => adjustStock(items, product.id, 1))}
                    disabled={product.stock === Number.MAX_SAFE_INTEGER}
                  >
                    Restock +1
                  </button>
                  <button
                    onClick={() => handleEditProduct(product)}
                  >
                    Edit
                  </button>

                </div>
              </div>
            ))}
        </div>
      </section>

    </div>
  );
}

export default App;
