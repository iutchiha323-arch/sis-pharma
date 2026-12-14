# SIS PHARMA — Database Architecture (Stage 2.1)

الحالة: **مسودة للاعتماد** — لا يُبدأ 2.2 قبل موافقة مالك المشروع.
نطاق هذه الوثيقة: التصميم فقط. لا جداول ولا كود في 2.1.

## 1. مراجعة الوضع الحالي
- المستودع: pnpm workspace + `packages/core` (منطق نقي بلا DB: logger, FEFO).
- لا توجد قاعدة بيانات أو أمان أو واجهات بعد (Stage 1 فقط).
- الخادم المركزي (FastAPI/PostgreSQL) مؤجل إلى Stage 13. هذه الوثيقة تخص قاعدة البيانات المحلية.

## 2. محرك القاعدة لكل منصة
| المنصة | المحرك | التشفير | الحالة |
|---|---|---|---|
| Android | SQLite + SQLCipher | SQLCipher | مرشح — يُتحقق منه فعلياً في 2.5 |
| Windows | SQLite + SQLCipher عبر Tauri 2 (أو بديل مختبر) | SQLCipher | مرشح — التوافق يُختبر في 2.5 قبل الاعتماد النهائي |
| Web | SQLite WASM (محدود) أو الاعتماد على الخادم | لا يوجد ضمان مكافئ لـ SQLCipher | مقيّد — لا يُدّعى فيه أمان القاعدة الأصلية |
| مركزي | PostgreSQL | — | Stage 13 فقط |

مبدأ: مخطط SQL واحد (migrations مشتركة) + Storage Adapter لكل منصة (2.4).
لا تُعتمد أي مكتبة قبل التحقق من الصيانة والترخيص والتوافق (2.5).

## 3. اصطلاحات عامة
- **المعرفات:** UUID نصي (TEXT 36)، يُولَّد في التطبيق (مقترح: UUIDv7 لترتيب زمني أفضل للفهارس).
- **الوقت:** `created_at` / `updated_at` بصيغة INTEGER (Unix ms, UTC). الحقول `created_by` / `updated_by` تشير إلى `users.id`.
- **المال:** INTEGER بأصغر وحدة عملة (بدون float). `currency_code` في إعدادات الصيدلية.
- **الكميات:** INTEGER بأصغر وحدة بيع للمنتج (base unit)، والتحويل بين العبوات عبر `product_units`.
- **الحذف:** لا حذف فعلي للسجلات المالية والمخزنية. الحقل `status` (active/inactive/void) والتصحيح بقيود عكسية.
- **عزل الصيدلية:** كل جدول أعمال يحوي `pharmacy_id NOT NULL` (يُستعمل محلياً بصيدلية واحدة، وجاهز للتوسع).
- **جاهزية المزامنة (دون تنفيذها):** `row_version INTEGER` و`origin_device_id` على الجداول التشغيلية. جداول المزامنة نفسها تُصمَّم في Stage 13.
- **PRAGMAs إلزامية عند كل اتصال:** `foreign_keys=ON`, `journal_mode=WAL`, `synchronous=FULL` (يُراجع بالقياس).

## 4. الجداول حسب المجموعات
**A — النظام والأمان (تُنفَّذ في 2.2/2.3):**
`schema_migrations`, `pharmacies`, `devices`, `users`, `roles`, `permissions`, `role_permissions`, `user_roles`, `user_sessions`, `login_attempts`, `audit_events`, `settings`

**B — الكتالوج والمخزون (2.2):**
`medicine_catalog_entries` (عالمي، منفصل تماماً عن المخزون), `categories`, `products` (`catalog_entry_id` اختياري + `is_custom`), `product_units`, `product_barcodes`, `storage_locations`, `batches`, `inventory_balances`, `inventory_movements` (append-only)

**C — الأطراف والعمليات (2.2):**
`suppliers`, `customers`, `cash_registers`, `shifts`, `sales`, `sale_items`, `sale_item_batches`, `sale_returns`, `sale_return_items`, `purchases`, `purchase_items`, `purchase_returns`, `purchase_return_items`, `payments`, `cash_movements`

**D — مؤجلة بهجرات لاحقة (لا تُنشأ في Stage 2):**
- Stage 5: `accounts`, `journal_entries`, `journal_lines`, `accounting_periods`, `documents`, `document_sequences`
- Stage 6: `stock_counts`, `stock_count_items`, `stock_transfers`, `transfer_items`
- Stage 7: `notifications`
- Stage 9: `backup_records`
- Stage 10: `licenses`, `license_activations`
- Stage 13: `sync_operations`, `sync_conflicts`

> قرار للاعتماد: 2.2 ينفّذ المجموعات A+B+C فقط، والباقي بهجرات لاحقة.

## 5. العلاقات الأساسية (ER)
```mermaid
erDiagram
  pharmacies ||--o{ users : has
  pharmacies ||--o{ devices : has
  users }o--o{ roles : user_roles
  roles }o--o{ permissions : role_permissions
  medicine_catalog_entries |o--o{ products : "optional link"
  categories ||--o{ products : groups
  products ||--o{ product_units : has
  products ||--o{ product_barcodes : has
  products ||--o{ batches : has
  batches ||--o{ inventory_balances : tracked_in
  storage_locations ||--o{ inventory_balances : holds
  products ||--o{ inventory_movements : moves
  batches ||--o{ inventory_movements : moves
  customers ||--o{ sales : buys
  users ||--o{ sales : sells
  shifts ||--o{ sales : contains
  sales ||--|{ sale_items : has
  sale_items ||--o{ sale_item_batches : allocated_from
  batches ||--o{ sale_item_batches : consumed
  sales ||--o{ sale_returns : returned_by
  sale_returns ||--|{ sale_return_items : has
  suppliers ||--o{ purchases : supplies
  purchases ||--|{ purchase_items : has
  purchase_items }o--|| batches : creates
  purchases ||--o{ purchase_returns : returned_by
  cash_registers ||--o{ shifts : opens
  shifts ||--o{ cash_movements : records
  users ||--o{ audit_events : performs
```

## 6. المفاتيح والقيود
- **PK:** `id TEXT` في كل جدول. جداول الربط: PK مركّب أو `id` + UNIQUE على الزوج.
- **FK:** كلها مفعّلة. `ON DELETE RESTRICT` افتراضياً. لا CASCADE على بيانات مالية أو مخزنية.
- **UNIQUE (ضمن الصيدلية):** `users.username`, `products.sku`, `product_barcodes.barcode`, `(product_id, batch_no, expiry_date)` في `batches`, `sales.invoice_no`, `purchases.invoice_no`.
- **CHECK:** الكميات والمبالغ غير سالبة حيث ينطبق، `inventory_balances.quantity >= 0` (يُرفع فقط بسياسة صريحة مفعّلة)، `expiry_date` صالح، `status` ضمن قيم محددة.
- **منع التكرار:** `UNIQUE` + فهارس جزئية لـ `status='active'`.
- **الفهارس المبدئية:** بحث المنتج (اسم، SKU، باركود)، `batches(product_id, expiry_date)` لـ FEFO، `inventory_movements(product_id, created_at)`، `sales(created_at)`، `audit_events(created_at)`. تُقاس وتُعدَّل لاحقاً بالاختبار.

## 7. سلامة المخزون والمال
- `inventory_movements`: سجل **إضافة فقط** (sale, purchase_receive, return_in/out, adjustment, expiry_writeoff, transfer). لا UPDATE ولا DELETE عليه.
- `inventory_balances`: رصيد مخزَّن يُحدَّث **في نفس المعاملة** مع الحركة، وقابل لإعادة الحساب والتحقق من الحركات.
- التخصيص FEFO: يستخدم `allocateFefo` الموجود في `@sis/core`، والنتيجة تُحفظ في `sale_item_batches`.
- الدفعات المنتهية لا تُباع (تُرفض في طبقة الخدمة وقيد DB حيث أمكن).
- تصحيح الأخطاء: بحركة/قيد عكسي مع سبب ومستخدم، ولا تعديل للتاريخ.

## 8. استراتيجية المعاملات
- كل عملية أعمال حرجة (بيع، إرجاع، استلام مشتريات، تسوية) = **معاملة واحدة** `BEGIN IMMEDIATE ... COMMIT`.
- فشل أي خطوة = `ROLLBACK` كامل، بلا سجلات جزئية.
- كاتب واحد في كل مرة لكل ملف قاعدة، والقراءات لا تحجب البيع (WAL).
- كتابة الـ audit تتم في **نفس معاملة** العملية الحساسة (يُفصَّل في 2.8).
- لا تصل الواجهات للقاعدة مباشرة: الوصول عبر Storage Adapter فقط (2.4).

## 9. عزل الصيدلية
- `pharmacy_id` إلزامي في كل جدول أعمال، وكل استعلام يمر بنطاق الصيدلية داخل الـ Adapter.
- القاعدة المحلية تخص صيدلية واحدة، والعزل الفعلي بين صيدليات متعددة يُطبَّق في الخادم (Stage 13).

## 10. الأمان (ما يخص التصميم)
- لا مفاتيح تشفير أو أسرار في القاعدة أو الكود. إدارة المفاتيح في 2.5/2.9.
- كلمات المرور: Argon2id فقط (2.6)، ولا نص صريح مطلقاً.
- الصلاحيات تُفرض في طبقة الخدمات والـ Adapter، لا في الواجهة فقط (2.7).

## 11. قرارات تحتاج اعتماد المالك
1. UUIDv7 مقابل UUIDv4 (المقترح: v7).
2. المال كـ INTEGER بأصغر وحدة عملة (المقترح: نعم). ما العملة الافتراضية؟
3. تنفيذ A+B+C فقط في 2.2 وتأجيل المحاسبة والوثائق لـ Stage 5.
4. الويب: تقييد صريح لضمانات التخزين المحلي (لا ادعاء تشفير).

## 12. حدود معروفة
- لا تُعتبر أي مكتبة أو إصدار مُتحقَّقاً منه قبل 2.5.
- مخطط الجداول أعلاه تصميم، ولم يُنفَّذ أو يُختبر بعد.

## 13. معيار إنجاز 2.1
وثيقة معمارية واضحة + مخطط معتمد من المالك قبل 2.2. **غير مكتمل حتى الاعتماد.**

## 14. سلسلة سجل التدقيق وحمايتها داخل القاعدة (2.8.2.6)
الهجرة `0004_audit_chain_guard` تضيف triggerين على `audit_events` (إدخال فقط، قبل الكتابة):
- `audit_events_require_signature`: يرفض أي صف جديد بلا `hmac` أو `hmac_version` برسالة `audit_unsigned`.
- `audit_events_require_chain`: للصفوف الموقّعة فقط. يرفض الصف إذا لم يكن `seq` يساوي آخر `seq` للصيدلية نفسها + 1 (أو 1 للأول)، أو إذا لم يكن `prev_hmac` يساوي `hmac` آخر صف لها (NULL للأول، وNULL بعد صف قديم غير موقّع). الرسالة `audit_chain_broken`، وهي نفس رسالة فحص `appendAudit`.
- الـ triggerان لا يتنافسان على الرسالة: الصف غير الموقّع يأخذ `audit_unsigned` دائماً. وسلسلة كل صيدلية مستقلة عن غيرها.
- `errors.ts`: الرسالتان تتحولان إلى `StorageError("rule")` برسالة اسم القاعدة فقط، بلا قيم من الصف.
- الصفوف القديمة غير الموقّعة (قبل 0004) لا تُمسّ. وأول صف موقّع بعدها يأخذ `prev_hmac = NULL` ويكمل `seq`.
- التراجع `down` يحذف الـ triggerين فقط ولا يلمس أي صف. وبعد `up` من جديد تعود الحماية، وأي صف أُدخل أثناء غيابها يبقى في مكانه، والصف التالي يكمل من آخر صف ولو كان فيه فجوة (ويكشفها 2.8.3).
- الشرط على الاتصال: `PRAGMA recursive_triggers = ON` على كل اتصال (كما في 0001). بدونه يتجاوز `INSERT OR REPLACE` حماية الحذف والتعديل. ويضبطه الـ migrator عند فتح التخزين، ويثبت ذلك اختبار.
- لا يفحص الـ trigger قيمة `hmac` نفسها، لأن المفتاح خارج القاعدة. التحقق من القيمة هو 2.8.3. فصف بروابط صحيحة وقيمة `hmac` مختلقة تقبله القاعدة، ويكشفه التحقق لاحقاً.
- من يملك ملف القاعدة ومفتاح تشفيرها يستطيع حذف الـ triggers، فهي طبقة حماية من الأخطاء والاعتداءات العادية وليست حداً أمنياً مطلقاً. والكشف النهائي بالتحقق من التوقيع (2.8.3).
- الاختبارات: `audit-signature-guard.test.ts` (6.2)، `audit-chain-guard.test.ts` (6.3)، `audit-chain-storage.test.ts` (6.4)، `audit-chain-attacks.test.ts` (6.5). لم تُجرَّب على جهاز حقيقي بعد (SQLite لأندرويد و SQLCipher)، فقط `node:sqlite`.

## 15. مفتاح توقيع سجل التدقيق في التطبيق (2.8.2.7)
- مفتاح التوقيع **منفصل** عن مفتاح تشفير القاعدة: 32 بايت عشوائية (64 حرف hex صغير) تُنشأ عند أول تشغيل وتُحفظ في SecureStore باسم `auditkey.<اسم القاعدة>`، ومفتاح القاعدة يبقى باسم `dbkey.<اسم القاعدة>`. لا يدخل المفتاح قاعدة البيانات ولا سجلاً ولا رسالة خطأ.
- مصدر المفتاح **مؤقت** حتى 2.9.1، وهو `loadAuditKey` في `packages/db/src/audit-key.ts`. `hmac_version` = 1 في كل صف جديد، ويُرفع الرقم عند تدوير المفتاح.
- مفتاح مخزن بصيغة خاطئة يُرفض ولا يُستبدل (`key_invalid`). وإن لم يوجد مفتاح وفي القاعدة صفوف موقّعة، يُرفض إنشاء مفتاح جديد (`key_missing`) ولا يفتح التطبيق، لأن تلك الصفوف لن يمكن التحقق منها أبداً (2.8.3). وقاعدة قديمة بلا صفوف موقّعة تحصل على مفتاح جديد.
- استدعاءان متزامنان لأول مرة ينشئان مفتاحاً واحداً فقط.
- إن فشل تسجيل حدث رفض أو فشل (2.8.2.4) يُسجَّل رمز الخطأ فقط عبر `onAuditFailure`، بلا قيم.
- شاشة الفحص في التطبيق فيها فحص جديد: حدثان موقّعان على الجهاز بقيمتي HMAC مختلفتين و`seq` متتالٍ. وهو أول تشغيل لـ triggers الهجرة 0004 على SQLite لأندرويد مع SQLCipher، ولا يُعتمد قبل بناء APK (3.6، 3.7).
- الاختبارات: `audit-key.test.ts`.

## 16. فحص سلسلة التدقيق (2.8.3.1)
- الدالة `verifyAuditChain` في `packages/db/src/audit-verify.ts` نقية: لا قاعدة ولا مفتاح مخزَّن. تأخذ صفوف صيدلية واحدة مرتبة بـ `seq` من الأقدم، وموقّعاً لكل `hmac_version`، وترجع تقريراً.
- تعيد حساب كل HMAC من الحقول المخزنة، وتفحص أن `prev_hmac` يساوي hmac الصف السابق، وأن `seq` متصل بلا فجوات ولا تكرار.
- الأكواد: `wrong_pharmacy`، `row_malformed`، `seq_gap` (حذف)، `seq_out_of_order` (تغيير ترتيب أو تكرار)، `unsigned_after_signed` (إزالة توقيع)، `hmac_malformed`، `unknown_key_version`، `prev_hmac_mismatch`، `hmac_invalid` (تعديل أو مفتاح آخر). كل نتيجة فيها الكود و`seq` و`id` فقط، بلا قيم من الصف.
- الصف المعدَّل لا يرمي استثناءً: هو نتيجة في التقرير. والاستثناء (`StorageError("invalid")`) للمدخلات الخاطئة أو لموقّع يفشل، بلا مفتاح في الرسالة.
- الصفوف القديمة غير الموقّعة مقبولة قبل أول صف موقّع فقط، وبعده تُعتبر إزالة توقيع.
- بعد صف سيئ تُقارن الصفوف التالية بما هو **مخزَّن**، فيعطي تعديل واحد نتيجة واحدة موضعية.
- `next` في التقرير يسمح بالفحص على دفعات (2.8.3.2) بنفس نتيجة الفحص الكامل.
- حدّان معروفان: حذف **آخر** الصفوف لا يُكشف هنا (2.8.3.3)، ومن يملك مفتاح التوقيع يستطيع إعادة توقيع تاريخ مُعاد كتابته (حماية المفتاح في 2.9.1).
- الاختبارات: `audit-verify.test.ts`.

## 17. فحص السلسلة على التخزين ونقطة التحقق (2.8.3.2 إلى 2.8.3.5)
- `storage.verifyAuditChain(scope)` تقرأ سجل صيدلية واحدة على دفعات (الافتراضي 500 صف) فلا يُحمَّل السجل كله في الذاكرة، وتتطلب صلاحية `audit.view` (أو نطاق النظام)، وتختار الموقّع حسب `hmac_version` (`audit` للنسخة الحالية و`auditVerifiers` للنسخ الأقدم).
- نقطة التحقق هي آخر `seq` وآخر `hmac` (بصيغة `seq:hmac`) وتُحفظ **خارج ملف القاعدة**. تُكتب بعد كل معاملة مثبتة أضافت صف تدقيق، ولا تنخفض أبداً، ولا تُصلَح إن تلفت، ولا تتحرك فوق تاريخ يخالفها.
- حالات `checkpoint` في النتيجة: `unavailable` (لا مخزن)، `none`، `created`، `match`، `tail_missing` (حُذفت آخر الصفوف)، `mismatch` (استُبدل التاريخ)، `unreadable`. وتكون `ok` خطأ في الثلاث الأخيرة. وسلسلة فيها مشاكل لا تُعتمد أبداً.
- على أندرويد: `openAppStorage` يحفظها في SecureStore (Keystore) باسم `auditcp.<اسم القاعدة>.<معرف الصيدلية>` عبر `createKeyedCheckpointStore`. وشاشة الفحص فيها فحصان على الجهاز: سلامة السلسلة كاملة، وتطابق نقطة التحقق مع آخر صف.
- اختبارات الهجمات (2.8.3.4): `audit-attacks-storage.test.ts`. حدود معروفة لا يكشفها أي فحص: عمود `row_version` غير موقّع، ومن يملك مفتاح التوقيع ويستطيع كتابة مخزن نقطة التحقق معاً يستطيع استبدال آخر السجل، ومخزن فُرّغ ينسى حذفاً سابقاً. حماية المفتاح والمخزن معاً هي 2.9.1.
- (2.9.1.3) مفتاح القاعدة ومفتاح التدقيق ونقاط التحقق ورمز الجلسة تمر الآن عبر مخزن الأسرار `secret-vault.ts` بالأسماء نفسها (`dbkey.*` و`auditkey.*` و`auditcp.*` و`sis.session`)، ولا يستورد `expo-secure-store` إلا `apps/mobile/src/secret-store.ts`.

## 18. الويب (المهمة 3.16.5)
قاعدة الويب المحلية هي **SQLite WASM** يحتفظ بها المتصفح في نظام ملفاته الخاص، عبر `expo-sqlite` نفسها المستعملة على أندرويد (لا تبعية جديدة). القرارات:

| ما | على الويب | لماذا |
|---|---|---|
| التشفير | **لا يُشفَّر** شيء. قاعدة SQLite عادية بلا SQLCipher وبلا مفتاح | لا مكان آمن للمفتاح في المتصفح (3.16.3)، ولا يُدّعى ما لم يُنفَّذ (قاعدة 10) |
| مفتاح القاعدة ومفتاح التدقيق ونقطة التحقق | لا تُصنع ولا تُحفظ | مخزن أسرار الويب يرفضها |
| سجل التدقيق | لا يُكتب على الويب: `openStorage` بلا موقّع، و`tx.audit` يرفض | سلسلة موقّعة بمفتاح غير محمي لا قيمة لها. يُعاد النظر فيه مع الخادم (المرحلة 13) |
| نافذة واحدة | قفل Web Lock لكل قاعدة؛ النافذة الثانية تُرفض بـ `in_use_elsewhere` ولا تلمس الملف | منع كتابتين على الملف نفسه |
| متصفح ناقص | يُرفض قبل أي فتح مع قائمة بما ينقصه: صفحة غير آمنة، WebAssembly، SharedArrayBuffer، عزل COOP/COEP، نظام الملفات الخاص، Web Locks | رسالة واضحة بدل تعليق صامت |
| بقاء البيانات | طلب `persist()` من المتصفح (بذل جهد فقط) | يقلل خطر مسحها عند ضيق المساحة |

الحدود (تظهر في إشعار قيود الويب، ويُعرض في 3.16.6):
- يستطيع من يفتح ملف تعريف هذا المتصفح قراءة البيانات. لا يُستعمل على جهاز لا يوثق به.
- قد تُفقد البيانات إذا مُسحت بيانات الموقع أو رفض المتصفح الحفظ الدائم. النسخ الاحتياطي في المرحلة 9.
- الخادم الذي يستضيف الصفحة يجب أن يرسل `Cross-Origin-Opener-Policy: same-origin` و`Cross-Origin-Embedder-Policy: require-corp` (خادم التطوير يرسلهما من `metro.config.js`؛ الإنتاج في 12.7).
- **لم يُفتح المتصفح بعد**: لم يُتحقق من فتح SQLite WASM ولا من بقاء ملفه بعد إعادة التحميل ولا من سلوك نافذتين. الاختبارات في Node تستعمل SQLite الخاصة بـ Node بدل SQLite WASM.
- الكود: `packages/db/src/web-database.ts` (قواعد نقية)، `apps/mobile/src/database.web.ts`. الاختبارات: `packages/db/test/web-database.test.ts` و`scripts/test/web-storage.test.mjs`.

## ملحق 4.7.1 — أعمدة دليل الأدوية (هجرة 0005)
`medicine_catalog_entries` يبقى عالمياً ومفصولاً عن المخزون. أضافت 0005: `status` (active/inactive) و`row_version` و`search_text` (نص البحث المطبَّع تكتبه طبقة core)، وفهارس للاسم والحالة والباركود، ومنع الحذف الفعلي، ورفض الاسم التجاري أو المصدر الفارغ على مستوى القاعدة. لا بيانات أدوية في الهجرة. التراجع (down) يُرفض ما دام أي إدخال معطّل حتى لا يعود نشطاً بصمت.

## ملحق 4.16.1 — طلبات وأوامر الشراء (هجرة 0006)
أضافت 0006 أربعة جداول فقط ولا تلمس أي جدول قائم ولا تُدخل أي صف: `purchase_requests` و`purchase_request_items` (طلب الشراء: ملاحظة داخلية بما نحتاجه، والمورد فيها اختياري) و`purchase_orders` و`purchase_order_items` (أمر الشراء: موجّه إلى مورد واحد، وقد ينشأ من طلب أو مستقلاً، وبنده قد يشير إلى بند الطلب الذي جاء منه عبر `request_item_id`).
- **القواعد على مستوى القاعدة (على نمط `purchases`):** يبدأ كل سجل مسودة؛ لا يُحذف فعلياً (يُلغى بسبب)؛ البنود لا تتغير إلا والأب مسودة؛ بعد الاعتماد تتجمد حقول الرأس؛ الاعتماد يتطلب `approved_at` و`approved_by`؛ الإلغاء يتطلب سبباً؛ حسابات الإجمالي وسطر البند ووحدة البيع مفروضة بـ CHECK؛ الرقم فريد داخل الصيدلية فقط؛ كل مفتاح أجنبي مركّب مع `pharmacy_id` فلا يرتبط سجل بمورد أو منتج من صيدلية أخرى.
- **الحالات:** الطلب: `draft`, `approved`, `converted`, `cancelled`. الأمر: `draft`, `approved`, `partially_received`, `received`, `cancelled`. القاعدة ترفض الحركات المستحيلة فقط (الرجوع إلى مسودة، تغيير سجل منتهٍ، التحويل أو الاستلام قبل الاعتماد). قائمة الانتقالات الكاملة وتحويل الطلب إلى أمر في 4.16.3.
- **ما لم يُفعل عمداً:** لا عمود كمية مستلمة في بنود الأمر (الاستلام الجزئي في 4.17 يقرر طريقته)؛ لا ربط بالاستلام `purchases` (4.16.4، بهجرة 0007)؛ لا فحص أن بند الأمر يتبع نفس طلب الأمر (يفرضه التحويل في 4.16.3).
- **الصلاحيات:** أُضيفت الجداول الأربعة إلى `ACCESS_POLICY` بلا صلاحية قراءة أو كتابة، أي للنظام فقط حتى 4.16.2 (الاختبار الذي يطلب سطر سياسة لكل جدول يبقى ناجحاً).
- **التراجع (down):** يُرفض ويبقى كل شيء كما هو ما دام في أي جدول منها صف، حتى لا تضيع بيانات عمل.
- الاختبارات: `packages/db/test/purchase-orders-migration.test.ts`.

## ملحق 4.17 — الاستلام الجزئي لأمر الشراء (بلا هجرة)
قرار 4.17: **لا عمود جديد ولا هجرة**. ما وصل من الأمر يُحسب من الفواتير **المكتملة** المرتبطة به (`purchases.order_id` و`status = 'completed'`)، فلا يخالف حركات المخزون التي أنشأتها تلك الفواتير. المسودة والملغاة لا تُحسب.
- **الحساب:** كمية كل منتج في الفواتير المكتملة (بالوحدة الأساسية) تُوزَّع على أسطر الأمر لذلك المنتج بترتيب إنشائها. الكود: `packages/core/src/purchase-order-receiving.ts` (`orderProgress`).
- **الحالات:** الأمر `approved` ثم `partially_received` بعد أول استلام لا يغطي كل الأسطر، ثم `received` عند وصول كل سطر كاملاً. الانتقالات تسمح بها هجرة 0006 أصلاً. أمر `partially_received` لا يُلغى (`status_invalid`).
- **المسودة:** `createPurchaseDraftFromOrder` تأخذ الأسطر الواصلة في هذه الدفعة فقط (`batches`)، وكل سطر بكميته `unitQuantity` (وإن تُركت: كل المتبقي لذلك السطر). أكثر من المتبقي يُرفض `order_over_received`. تبقى مسودة واحدة مفتوحة لكل أمر (`order_has_draft`).
- **الاستلام:** `receivePurchase` يرفض منتجاً ليس في الأمر (`order_mismatch`) وكمية أكبر من المتبقي بعد احتساب الفواتير المستلمة (`order_over_received`)، ولا يكتب شيئاً عند الرفض. الأمر ومعه حركات المخزون والتدقيق في معاملة واحدة.
- **المبالغ:** خصم السطر وضريبته وخصم الأمر الكلي يُقسَّم على الدفعات بالنصيب التراكمي (الجزء الصحيح من الإجمالي × ما وصل حتى الآن ÷ المطلوب، مطروحاً منه ما أُعطي سابقاً)، فمجموع الفواتير يساوي الأمر تماماً دون كسر. السعر هو سعر سطر الأمر.
- **القراءة:** `getPurchaseOrderReceiving` (تتطلب `purchases.view`) تعيد المطلوب والواصل والمتبقي لكل سطر.
- **ما لم يُفعل عمداً:** شاشة للاستلام الجزئي (4.17 للمنطق فقط)، وإغلاق المتبقي من أمر دون استلامه (يحتاج قراراً لاحقاً)، وأثر إلغاء فاتورة مكتملة على الأمر (مرتجعات الشراء 4.26).
- الاختبارات: `packages/db/test/purchase-partial-receive.test.ts` و`packages/db/test/purchase-order-receive.test.ts`.
