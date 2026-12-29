/** A color can be offered only when the sheet marks it available and stock is above zero. */
export function isSellableColor(color) {
  const stock = Number(color?.stock ?? color?.stock_quantity);
  const available = color?.available === true || Number(color?.available ?? color?.is_available) === 1;
  return available === true && Number.isFinite(stock) && stock > 0;
}

export function sellableColors(product) {
  if (!product?.active) return [];
  return (product.colors || []).filter((color) => isSellableColor(color));
}
