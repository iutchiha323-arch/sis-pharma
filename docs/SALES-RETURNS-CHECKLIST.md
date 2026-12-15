# Sales returns and refunds checklist (task 4.25)

**Status: NOT RUN** — this checklist is a manual device/browser/desktop verification record. Automated tests do not prove that the rendered screens, cash drawer, card terminal, printer, or physical stock workflow were exercised.

## Preconditions

- Use a non-production test database with a backup.
- Prepare one completed cash sale, one card or bank-transfer sale, one split-payment sale, one partially paid/on-account customer sale, and a sale with a line discount plus invoice discount and tax.
- Prepare two stock batches/locations for at least one product, and record their exact balances before the test.
- Prepare one user with `sales.return` and an open shift, one user with `sales.return` but no open shift, and one user without `sales.return`.
- Record the app version, platform, device/browser, test date, tester, and the final outcome before changing this checklist's status.

## Functional checks

- [ ] A user without `sales.return` cannot see or submit the return form, and direct core calls are refused.
- [ ] A completed cash sale can be partially returned; the original batch/location stock is restored, the outgoing cash payment is recorded, and the cash drawer has one linked negative `refund` movement on the caller's own open shift.
- [ ] A cash refund is refused without the caller's own open shift, and the entire operation leaves return, payment, stock, cash, and audit tables unchanged.
- [ ] A card, bank-transfer, wallet, or other non-cash refund is limited to the net amount originally collected by that method and does not create a cash-drawer movement.
- [ ] For an unpaid/partially paid customer invoice, the return reduces the remaining invoice amount first; only an excess over that balance is refunded.
- [ ] Split-method payments are refunded only through the original methods and never beyond each method's still-available collected amount.
- [ ] Invalid, fractional, zero, negative, duplicated, foreign-invoice, and over-return quantities are refused without partial writes.
- [ ] A second return cannot exceed the remaining quantity on any original sale allocation.
- [ ] Line and invoice discounts plus tax are allocated without drift; a full return equals the exact original saved invoice total.
- [ ] Products taken from more than one batch/location are returned to their original batch/location allocations; original sale rows, original payments, and original sale movements remain unchanged.
- [ ] The sales history shows completed returned totals, net retained payments, and the correct remaining invoice amount after each return.
- [ ] The audit event is appended and contains only aggregate counts, not customer/product/reason/payment details.
- [ ] The return form, status messages, amounts, and navigation render correctly in Arabic RTL and English.
- [ ] Screen sizing, keyboard avoidance, disabled/loading states, and back navigation behave correctly on target devices.

## Platform record

| Platform | App/build/browser | Device/OS | Tester/date | Result/notes |
|---|---|---|---|---|
| Android phone | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Android tablet | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Web | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Windows | NOT RUN | NOT RUN | NOT RUN | NOT RUN |

## Closeout

- [ ] Automated test command `pnpm test` passed in the project environment.
- [ ] Automated typecheck command `pnpm typecheck` passed in the project environment.
- [ ] Manual checks above were actually run and this document was updated with evidence.
- [ ] `docs/SPEC.md` remains unchanged.

Do not change `NOT RUN` to `PASS` until the corresponding platform was actually exercised and its build/device details and observations have been recorded.
