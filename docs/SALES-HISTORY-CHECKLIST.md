# Sales history and invoice detail check list (task 4.24.5)

STATUS: NOT RUN. The sales-history query, invoice-detail query, bilingual display helpers and source-level screen wiring have automated tests. `packages/db/test/sales-history-flow.test.ts` also exercises the list-to-detail route against real in-memory SQLite storage and real access enforcement. These tests do NOT render React Native and do NOT prove how the screen looks, scrolls or behaves on a real device or browser. Run this list on every available target and record the exact build and result before changing STATUS.

## Before testing
1. Install a test build that includes 4.24.4.3. Record the app version, commit and target (Android, Web or Windows).
2. Prepare at least two cashier accounts (role `cashier`, `sales.view` only), each with its own open shift; an `accountant` account (has `sales.view_all` but NOT `users.view`); a `manager` or owner account (has both); and a `storekeeper` account (no sales permission). If the build lets the owner create a restricted role (`roles.manage`), also prepare an account with `sales.view` but without `customers.view` and without `products.view`; every default role that can view sales has both of those permissions.
3. Create an active product with a base-unit price and a second selling unit (for example, a carton with a conversion factor of 10). Receive enough unexpired stock.
4. Create an active customer. Make sales as both cashiers: one with multiple lines/units and split cash/card payments, one with a single payment, and one customer sale with no linked payment rows if the current POS flow supports that case.
5. Record the invoice numbers, stored totals, payment rows, stock balances and cash-drawer balances. These are the reference values; do not calculate replacements in the screen.

## A. Sales-history list, search and paging
- Sign in as Cashier A. Open the sales section and choose the sales-history tab. Only Cashier A's invoices appear.
- Search by a complete invoice number and by part of an invoice number. Then search by the customer name when the account has `customers.view`.
- Change each sale-status filter, refresh the list, and confirm the result set matches the stored records. A filter with no match shows the fixed empty-result message.
- Use “Show more” on a history with more than 50 invoices. Confirm the next page adds rows without repeating the previous page. Refresh or change a filter and confirm paging returns to the first page.
- Sign in as the `accountant` (`sales.view_all`): all sellers' invoices should be visible. Sign in as the storekeeper: the sales-history screen must not reveal invoice rows.

## B. Seller, customer and catalogue privacy
- As Cashier A, attempt to open an invoice belonging to Cashier B through the normal list; it must not appear. The core must continue to refuse a direct read of the other seller's invoice.
- Without `customers.view` (restricted role only; no default role lacks it): customer names and the customer column must not appear, and searching by a hidden customer name must not reveal a match. If no restricted role can be created in the build, record this item as NOT TESTABLE, not PASS.
- Without `users.view` (use the `accountant`, who can see all sales): other sellers' names must not be disclosed in the list or the detail, and searching by a seller's name must find nothing. This is also covered by the automated test `an accountant (sales.view_all, no users.view) ...`. Filtering by seller ID may still be available to the authorized all-sales reader.
- Without `products.view` (restricted role only): the invoice detail uses the fixed unavailable value for hidden product, unit and base-unit names. It must never substitute 0 or an empty value for a hidden name. If no restricted role can be created, record this item as NOT TESTABLE, not PASS.

## C. Open and inspect an invoice
- Select an invoice row. Confirm that the detail header matches its invoice number, business date, customer/seller visibility, saved status and totals.
- Compare subtotal, discount, tax and final total with the saved invoice. The screen must display the stored values; it must not recalculate totals from the displayed lines.
- Check every line: product label, sold unit, base unit, entered quantity, conversion factor, base-unit quantity, unit price, line discount, line tax and stored line total.
- Check every saved payment row: method, incoming/outgoing direction, retained amount, posted/void state, recorded time and shift ID. A cash amount should match the retained amount stored by the payment engine, not the cash originally tendered before change.
- For an invoice with no persisted payment rows, the screen says that no linked payment records exist. It must not infer or label the invoice as fully on account.
- Press Back. The same search text, status filter and page position should remain available. Open another invoice and use Retry after a temporary read failure.

## D. Read-only behaviour and persistence
- Compare sales, sale-item, payment, stock-movement and cash-movement records before and after opening, refreshing and closing invoice details. Reads must not add, edit, void, refund or delete records.
- Confirm that invoice detail offers no sale edit, void, refund or delete action. This screen is a read-only history view.
- Switch between POS and history, then return to POS. The in-memory cart should still be present because the POS screen remains mounted.
- Close and reopen the sales section. Confirm that history is read again from storage and that the saved invoices remain available.

## E. Arabic, English, appearance and usability
- Arabic: labels and messages are Arabic, the layout is right-to-left, and invoice amounts/identifiers remain readable without reordered digits.
- English: all screen words are English and the layout is left-to-right. No Arabic labels remain in the history or detail view.
- Check Day, Night, Black and White modes. Table/list rows, filters, selected rows, unavailable values, empty states and error cards must remain readable.
- Open the software keyboard while using search. Confirm the search field, filters, list and paging action remain reachable by scrolling. Rotate the phone and repeat on a tablet when available.
- Check long invoice numbers, long customer/product names, invoices with many lines and many payment rows. Buttons and row targets must be usable by touch without activating a neighbour.

## F. Web and Windows
- Web: repeat sections A–E in a supported browser. Record browser name/version. Use Tab and Shift+Tab to reach the search field, filters, invoice rows, detail Back and Retry actions. Confirm Enter/Space activate focused controls where applicable.
- Windows: when a Windows build exists, repeat sections A–E with keyboard and mouse. Confirm focus, scrolling and invoice selection work without a touch screen.
- Record every platform-specific difference. Do not mark a target PASS if it was not actually run and recorded; a build existing is not a test result.

## Known boundaries
- Automated tests cover the read models, permissions, display helpers, screen source contracts and real SQLite list-to-detail reads. They do not prove physical-device rendering, visual layout, keyboard avoidance, browser behaviour or Windows interaction.
- `paymentStatus = no_records` means there are no linked persisted payment rows. It does not distinguish a deliberate full-on-account sale from a legacy sale saved without payment input. The screen must not invent that distinction.
- `remainingAmount` in the history query is only the invoice total minus posted incoming payment rows, floored at zero. It is not the customer-debt ledger or a debt-settlement balance; debt settlement remains a separate task.
- Product and unit names in invoice details are current catalogue labels in the current schema, not historical name snapshots.
- This task adds no invoice mutation, refund, debt settlement, database migration, permission change or `docs/SPEC.md` change.
