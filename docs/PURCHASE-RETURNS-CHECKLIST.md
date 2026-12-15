# SIS PHARMA — Supplier purchase returns (4.26) manual checklist

Automated core and real-SQLite tests do not replace these platform checks. Record each result on the actual build; do not mark a platform as passed before trying it.

| Platform | Result | Build / device | Date | Notes |
|---|---|---|---|---|
| Android phone | NOT RUN | | | |
| Android tablet | NOT RUN | | | |
| Web | NOT RUN | | | |
| Windows | NOT RUN | | | |

## Required scenarios

1. Sign in as a user with `purchases.view` and `purchases.return`; open Products / Purchasing / Supplier purchase returns.
2. Confirm only completed (received) purchase invoices are listed. Draft and void invoices must not appear.
3. Open a received invoice; verify supplier, invoice number, date, product, batch, expiry, received quantity, previously returned quantity and available quantity.
4. Return part of one line. Confirm one completed purchase-return document and a negative `return_out` movement referencing its return item are recorded.
5. Confirm stock is reduced from the same product batch. The purchase invoice, purchase lines, unit cost and batch cost remain unchanged.
6. Return the remaining available quantity in a second transaction. Confirm the sum of return quantities never exceeds the received quantity and the available quantity becomes zero.
7. Try a zero, negative, decimal or excessive quantity. The operation must be refused without a partial return, movement or audit success event.
8. Consume some batch stock through an ordinary stock movement, then try to return more than the batch's current stock. The return must be refused atomically.
9. Sign in as a cashier or another user without `purchases.return`. The return screen must be hidden and direct service calls must be refused.
10. Confirm the return's saved amount is visible as a document value only. No supplier balance, payment, cash movement or bank movement is posted in 4.26; settlement belongs to the finance phase.
11. Verify the stock balance checker reports consistency after the successful scenarios.
12. Close and reopen the app, then confirm the return document and its stock movement remain in history.

## Safety boundaries

- No physical deletion or modification of posted purchase invoices, purchase lines, return lines or stock movements.
- A return is limited by both the unreturned quantity of its source purchase line and current on-hand stock in that batch.
- The stock-out is posted through `applyStockMovement` in the same transaction as the return document.
- No supplier-account, payable, payment, cash or bank settlement is implemented by this task.
