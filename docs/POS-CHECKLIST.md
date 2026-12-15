# POS screen check list (task 4.22.5)

STATUS: NOT RUN. The logic of the POS screen (cart, search, scan, save) is tested on real storage by `packages/db/test/pos-flow.test.ts` and the other
`pos-*.test.ts` files. Nobody has yet opened the screen on a device or in a browser: those tests prove what the code decides, not how the screen looks or
behaves. Run this list once on the Android build, then report each line as PASS or FAIL with the device name and the build. A FAIL is a new task, not a
reason to hide the line. When you have run it, change the STATUS line to say when, on what, and the result.

## Before you start
1. Sign in as the owner. On the home screen open a shift (opening amount 0). The sale is refused without an open shift.
2. In the products section make three products, each with a selling price above 0:
   - P1 "Amoxil 500": base unit only, price 100.
   - P2 "Panadol": base unit price 40, and a pack "carton" (factor 12, price 450) with the barcode `PANCARTON1`; give the base unit the barcode `PANBOX1`.
   - P3 "Old drug": price 100, then make it inactive.
3. Put stock: P1 = 10, P2 = 30 (any screen that receives stock: a purchase receipt or a stock adjustment). Give P1 two batches (for example 4 and 6) with different expiry dates.
4. Make a second user with the cashier role, and a third with the storekeeper role (users section).

## A. Opening the screen and permissions
- Owner: the sales section opens the POS screen with the search field, the empty cart and the words "السلة فارغة…". No save button while the cart is empty.
- Cashier: same as the owner. Storekeeper: the screen says in words that there is no permission to sell; there is no search field and no empty box.
- Sign out in the middle of a sale (if you can reach the button): nothing is saved, and signing in again shows an empty cart.

## B. Search and scan
- Type "amox": after a short pause "Amoxil 500" is listed. Press it: it goes into the cart at once (one unit), the field clears, "تمت الإضافة إلى السلة." shows.
- Type "pana": press "Panadol": a choice appears (base unit, carton ×12) with prices. Choose the carton: the cart has one line "carton".
- Type "old": "Old drug" is listed, but pressing it does nothing and a note says it is inactive.
- Type a name that does not exist: "لا توجد منتجات مطابقة.".
- Type `PANCARTON1` slowly, one key at a time: NOTHING is added while typing. Press the search key of the keyboard: the carton line grows to quantity 2.
- With a hardware scanner (if you have one): the scan ends with Enter and acts like the search key. If you have none, write "no scanner".
- Type `ZZZ999` and press search: "لا يوجد منتج بهذا الباركود." and the cart is unchanged.
- Arabic-Indic digits (for example ٣) typed in the quantity field are read as 3.

## C. The cart
- Change a quantity to 3: the line total and "إجمالي المنتجات" follow at once. Type 0, empty, or 1.5: the field says why, the line keeps its last good quantity.
- Type a very large quantity (above 1,000,000): refused with words, the line keeps its last good quantity.
- Add the same product again: the same line grows (no second line). Add it in another pack: a second line.
- "حذف" removes one line. "تفريغ السلة" needs a second press ("تأكيد تفريغ السلة"); "إلغاء" cancels it.
- Leave the sales section and come back: the cart is EMPTY (the cart lives in the memory of the screen). Write down whether this surprises you; it is a known limit, not a bug of this check.

## D. Saving
- P1 × 3: press "حفظ البيع". The card "تم حفظ البيع." shows the invoice number (S-YYYYMMDD-XXXXXX), the total 300, the cart is empty, and "بيع جديد" clears the card.
- The stock of P1 went down by 3, from the batch that expires FIRST (check in the batches section).
- Press save twice quickly: only ONE sale is made (check the invoice number and the stock).
- Put P1 × 20 (more than the stock) next to P2 × 1: the save is refused with "الكمية المتاحة غير كافية…" and the name of the short product; the cart stays as it was and nothing was taken from stock. Lower the quantity and save: it works.
- Change the price of P1 in the products section (for example to 150) while P1 is in the cart, then save: the card shows the NEW price. Write down that the cart showed the old one until then (known limit).
- Make P1 inactive while it is in the cart, then save: refused with words and the product name; the cart stays.
- Close the shift (home screen), then try to save: "لا توجد وردية مفتوحة باسمك…" and the cart stays. Open the shift again.
- Sign in as the storekeeper and try the sales section: no permission (see A).
- Turn off the network (airplane mode) and sell: it must work, everything is local.

## E. Direction, language and appearance
- Arabic: the screen reads right to left; the numbers are readable and the amounts have no wrong sign or order. Change the language: left to right, all words in English, no Arabic left on the POS screen.
- Check the four appearance modes: nothing is unreadable (text on colors, the danger and warning cards, the disabled save button).
- Open the keyboard: the search field, the quantity field and the save button stay reachable by scrolling. Rotate the phone and, if you have one, use a tablet: the screen still scrolls and nothing is cut.
- Touch targets: every button can be pressed with a finger without hitting its neighbour.

## F. Web and Windows
- Web (see docs/WEB-CHECKLIST.md to start it): repeat A, B and D. The browser may use another key for search; write what it is. Keyboard only: Tab reaches the search field, each result, the quantity fields, the buttons.
- Windows (only when a Windows build exists): repeat A, B and D. A USB scanner typing into the search field must act like the Android one.
- Write down anything that works differently from Android.
