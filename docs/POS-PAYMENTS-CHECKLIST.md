# POS payment flow check list (task 4.23.5)

STATUS: NOT RUN. The payment rules, persistence, dialog input conversion and source-level wiring have automated tests. The integrated payment route is exercised on real SQLite storage by `packages/db/test/pos-payment-flow.test.ts`. These tests do NOT render React Native and do NOT prove how the dialog looks, scrolls or behaves on a real device or browser. Run this list on each supported target and replace STATUS only after recording the device/build and the result.

## Before testing
1. Install a test build that includes 4.23.4.2. Record the app version, commit and target (Android, Web or Windows).
2. Sign in as the owner and open a shift with opening amount 0.
3. Create an active product with a price of 100 and at least 30 units in unexpired stock.
4. Create two active customers, for example "Ali Customer" and "Sara Customer".
5. Create or use a cashier account with the normal cashier role. Confirm that the cashier can view customers and create sales.
6. Record the starting stock, payment rows and cash drawer balance so the results can be checked after each sale.

## A. Open, cancel and edit the payment dialog
- Add one product to the cart. Press the existing save-sale action. The payment dialog opens; the sale is not saved yet.
- Confirm that the five methods appear: cash, card, bank transfer, electronic wallet and other.
- Add payment lines, change their methods and amounts, and remove a line. The final line cannot be removed; a maximum of 10 lines is enforced.
- Enter a blank amount, zero, a negative number, a fraction and a value above the supported limit. Each is refused with a fixed message; no typed value or raw exception is shown.
- Enter western digits, Arabic-Indic digits and Persian digits. Whole positive amounts should be accepted.
- Cancel the dialog. The cart remains unchanged and no sale, payment or cash movement is recorded.

## B. One method and change
- Make a sale with total 500 and pay exactly 500 in cash. Confirm success, the paid status and a payment row of 500.
- Make another sale with total 500 and tender 700 in cash. Confirm that the result reports change 200, but only 500 is recorded in the payment and the cash drawer.
- Try to tender 700 by card only. The core must reject the sale because change cannot be returned from a non-cash method. The dialog and cart remain available and stock does not change.

## C. Split payments
- Make a sale with total 1,000. Enter card 600 and cash 500.
- Confirm that the core reports tendered 1,100, paid 1,000 and change 100.
- Confirm that the stored payment rows are card 600 and cash 400. Confirm that exactly one sale cash movement of 400 is recorded and that it is linked to the cash payment row.
- Repeat with two non-cash methods. Confirm that no sale cash movement is written.
- Confirm that the order and labels shown in the result match the saved sale, not a separately calculated figure from the screen.

## D. Sale on account and customer choice
- Search for and select an active customer. Pay 400 toward a sale of 1,000. Confirm status "paid partially", remaining 600, and that the posted payment is linked to the selected customer.
- Select a customer and use the explicit full-on-account action. Confirm that the sale is saved with status "on account", the full total remains, and no payment or cash movement is recorded for the unpaid amount.
- Clear the selected customer and try to save a partial or fully unpaid sale. The core must reject it; no sale, payment, stock movement or cash movement is saved.
- Search for an inactive customer (if the customer screen allows one to be created and disabled). It must not be selectable for the dialog.

## E. Failure, repeated presses and persistence
- Cause a payment validation failure and confirm the cart and payment dialog remain available so the amounts can be corrected.
- Press confirm repeatedly while a save is in progress. Only one sale should be created.
- After a successful save, confirm the cart clears, the dialog closes and the returned payment summary is shown. Start a new sale and confirm the previous summary is no longer presented as the current sale.
- Re-open the sales section and inspect the sales, payment and cash movement records. Confirm that the payment amounts plus any remaining customer balance reconcile to the sale total, and that only cash received increases the drawer.
- Verify the stock decrease matches the completed sale. A failed payment must never reduce stock.

## F. Language, direction, themes and form usability
- Arabic: the dialog and all messages are Arabic and right-to-left. English: all payment words are English and left-to-right.
- Check Day, Night, Black and White appearance modes. Text, input borders, selected methods, disabled buttons, errors and notices must remain readable.
- Open the software keyboard and confirm the last payment line, customer picker, add/remove controls, confirm and cancel remain reachable by scrolling. Rotate the device and repeat on a tablet when available.
- Confirm repeated taps do not create duplicate payment lines or duplicate sales. Touch targets must be usable without pressing adjacent controls.

## G. Web and Windows
- Web: repeat sections A to F in a supported browser. Tab through customer search, customer results, payment methods, amount fields and dialog actions. Record browser and version.
- Windows: when the Windows build exists, repeat sections A to F. Confirm keyboard focus and scrolling work with keyboard and mouse.
- Write down any platform-specific difference. Do not mark a target PASS if it was not actually run.

## Known boundaries
- Automated tests prove the pure payment rules, real-storage transaction and screen source contracts; they do not prove physical-device rendering or input behaviour.
- `createSale` intentionally retains its legacy optional `payments` input for compatibility. The in-app POS screen is tested to always send `payments`, including an empty array for an explicit full-on-account sale. A direct legacy caller that omits `payments` still creates a sale without payment rows; removing that compatibility path requires a separate migration of every non-POS caller.
- Customer credit limits, permission specifically for selling on account and debt settlement are not introduced here. Debt settlement belongs to stage 5.9; refunds belong to 4.25.
