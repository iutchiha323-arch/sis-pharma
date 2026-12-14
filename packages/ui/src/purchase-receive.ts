// Task 4.15. The words of the receive-goods screen, Arabic and English. Nothing here reads the database or the clock. The core
// (purchase-receive.ts) decides every rule; this only names things.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "استلام البضاعة",
  note: "عند الاستلام تدخل كل أسطر الفاتورة المخزن بالوحدات الأساسية، وتصبح الفاتورة مستلمة ولا تُعدَّل بعدها. كل كمية تُسجَّل حركة ثابتة مرتبطة بالفاتورة، ولا تُغيَّر الأسعار.",
  location: "مكان الحفظ",
  noLocation: "بدون موقع",
  summaryLines: "الأسطر",
  summaryUnits: "الوحدات الداخلة",
  expiredWarning: "في الفاتورة دفعة منتهية. لا يمكن استلامها.",
  receive: "استلام البضاعة",
  receiving: "جارٍ الاستلام…",
  cancel: "إلغاء",
  confirm: "ستدخل كل كميات الفاتورة المخزن وتُسجَّل حركات لا يمكن حذفها. هل تريد الاستلام؟",
  done: "تم استلام البضاعة وتحديث المخزون.",
  forbidden: "ليست لديك صلاحية استلام البضاعة.",
  errors: {
    purchase_invalid: "تعذّر تمييز الفاتورة. أعد فتحها وحاول مرة أخرى.",
    location_invalid: "مكان الحفظ المختار غير صالح.",
    purchase_not_found: "الفاتورة غير موجودة.",
    not_draft: "هذه الفاتورة لم تعد مسودة: استُلمت من قبل أو أُلغيت. لم يتغيّر المخزون.",
    no_lines: "الفاتورة بلا أسطر، فلا شيء يُستلم.",
    product_not_found: "أحد المنتجات غير موجود.",
    product_inactive: "أحد المنتجات معطّل. فعّله أولاً ثم استلم. لم يتغيّر شيء.",
    batch_not_found: "إحدى الدفعات غير موجودة.",
    batch_mismatch: "إحدى الدفعات ليست للمنتج المذكور.",
    batch_inactive: "إحدى الدفعات معطّلة. لم يتغيّر شيء.",
    batch_expired: "إحدى الدفعات انتهت صلاحيتها، فلا تُستلم. عدّل المسودة أو ألغها. لم يتغيّر شيء.",
    location_not_found: "مكان الحفظ غير موجود.",
    location_inactive: "مكان الحفظ معطّل. اختر مكاناً آخر.",
    quantity_invalid: "كمية أحد الأسطر غير صالحة.",
    conflict: "تغيّرت الفاتورة منذ فتحها. أعد فتحها وحاول مرة أخرى. لم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية لهذه العملية.",
    failed: "تعذّر الاستلام، ولم يتغيّر شيء.",
    order_not_open: "أمر الشراء غير معتمد أو أُغلق. لم يتغيّر شيء.",
    order_mismatch: "في الفاتورة منتج ليس في أمر الشراء. لم يتغيّر شيء.",
    order_over_received: "كمية الفاتورة أكبر من المتبقي من أمر الشراء. عدّل المسودة. لم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Receive goods",
  note: "On receipt every line of the invoice goes into stock in base units and the invoice becomes received and cannot be edited. Each quantity is saved as a permanent movement linked to the invoice, and no price changes.",
  location: "Where to put it",
  noLocation: "No location",
  summaryLines: "Lines",
  summaryUnits: "Units coming in",
  expiredWarning: "The invoice has an expired batch. It cannot be received.",
  receive: "Receive the goods",
  receiving: "Receiving…",
  cancel: "Cancel",
  confirm: "Every quantity of the invoice will go into stock as permanent movements that cannot be deleted. Receive?",
  done: "The goods were received and stock was updated.",
  forbidden: "You are not allowed to receive goods.",
  errors: {
    purchase_invalid: "The invoice could not be identified. Reopen it and try again.",
    location_invalid: "The chosen location is not valid.",
    purchase_not_found: "The invoice was not found.",
    not_draft: "This invoice is no longer a draft: it was already received or cancelled. Stock did not change.",
    no_lines: "The invoice has no lines, so there is nothing to receive.",
    product_not_found: "A product was not found.",
    product_inactive: "A product is inactive. Activate it, then receive. Nothing was changed.",
    batch_not_found: "A batch was not found.",
    batch_mismatch: "A batch does not belong to the product named.",
    batch_inactive: "A batch is inactive. Nothing was changed.",
    batch_expired: "A batch has expired, so it is not received. Edit the draft or cancel it. Nothing was changed.",
    location_not_found: "The location was not found.",
    location_inactive: "The location is inactive. Choose another one.",
    quantity_invalid: "The quantity of a line is not valid.",
    conflict: "The invoice changed since it was opened. Reopen it and try again. Nothing was saved.",
    forbidden: "You are not allowed to do this.",
    failed: "The goods could not be received. Nothing was changed.",
    order_not_open: "The purchase order is not approved or is closed. Nothing was changed.",
    order_mismatch: "The invoice has a product that is not in the purchase order. Nothing was changed.",
    order_over_received: "The invoice quantity is more than what is still waiting on the purchase order. Edit the draft. Nothing was changed.",
  },
};

export type PurchaseReceiveWords = typeof AR;

export function purchaseReceiveWords(language: AppLanguage): PurchaseReceiveWords {
  return language === "en" ? EN : AR;
}
