# Sales invoice PDF check list (task 5.2.3)

STATUS: NOT RUN. Automated tests cover the routing rules, the fixed messages and the source-level wiring of the button. They do NOT render a PDF and do NOT prove how it looks on a device or browser. Record the build, the target and the result of each item before changing STATUS.

## Android
- [ ] Sign in as a cashier (`sales.view`, `products.view`, `documents.print`). Open a completed invoice and tap the PDF button; the share sheet receives a readable PDF.
- [ ] Open the PDF in a viewer: Arabic letters are joined, text runs right-to-left, and invoice number, date, quantities, prices, discounts, tax and the stored total match the invoice.
- [ ] Check A4 and 80 mm (change it in Settings > documents). On a long invoice nothing is cut off.
- [ ] Address, phone and footer follow the saved `sale_invoice` template.
- [ ] On a device with no sharing app, the print dialog opens instead.
- [ ] An account without `documents.print`: the button does not appear.

## Web browser
- [ ] The button opens the browser print dialog with the invoice. Save as PDF keeps Arabic text and the chosen paper size.

## Windows (Tauri window)
- [ ] The print dialog opens from the window; Save as PDF works for both paper sizes. If the window shows no dialog, record this as FAILED, not PASS.

## Data integrity
- [ ] After printing, the sales, payments, stock movements and cash drawer show the same numbers as before.
- [ ] A draft or void sale offers no button. A missing product name gives the fixed error, not a partial invoice.
