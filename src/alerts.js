// Low-stock email alerts for finished products (Heather's rule,
// Dec 14, 2026: reorder point is 5 for everything, and Vendabago
// emails her when any product's stock falls under its point).
//
// checkProductStockAlert runs after anything that can change a
// product's stock_on_hand — a manual product save, a production batch
// adding finished units, an order shipping. The crossing rule:
//   - stock < reorder_point and no alert sent yet for this low spell
//     → send one email and set low_alert_sent on the record.
//   - stock back at/above the point → clear low_alert_sent, so the
//     next drop below the point alerts again.
// The flag is only set when an email actually went out: while SMTP is
// unconfigured the mailer no-ops, the flag stays clear, and the first
// stock change after credentials land sends the pending alert instead
// of it being swallowed. Best-effort by design — an alert problem must
// never block the stock change that triggered it, so nothing here
// throws.

const mailer = require('./mailer');

async function checkProductStockAlert(store, product) {
  try {
    if (!store || !product || product.id == null) return product;
    const reorderPoint = Number(product.reorder_point || 0);
    const stock = Number(product.stock_on_hand || 0);
    if (reorderPoint > 0 && stock < reorderPoint) {
      if (product.low_alert_sent) return product;
      let shopName = '';
      try {
        const shop = await store.getMeta('shop');
        shopName = (shop && shop.name) || '';
      } catch { /* the shop name is decoration on the email, not the point */ }
      const sent = await mailer.sendMail({
        to: mailer.alertRecipient(),
        subject: `Vendabago low stock: ${product.title} — ${stock} left (reorder point ${reorderPoint})`,
        text: [
          `Low stock alert from Vendabago${shopName ? ` for ${shopName}` : ''}.`,
          '',
          `Product: ${product.title}`,
          `Stock on hand: ${stock}`,
          `Reorder point: ${reorderPoint}`,
          '',
          'Time to make more.',
        ].join('\n'),
      });
      if (!sent) return product;
      const updated = { ...product, low_alert_sent: true };
      await store.update('products', product.id, updated);
      return updated;
    }
    if (product.low_alert_sent) {
      const updated = { ...product, low_alert_sent: false };
      await store.update('products', product.id, updated);
      return updated;
    }
    return product;
  } catch (err) {
    console.error('Low-stock alert check failed (stock change continues):', err);
    return product;
  }
}

module.exports = { checkProductStockAlert };
