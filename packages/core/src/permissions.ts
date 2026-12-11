// Roles and permissions (task 2.7.1). Pure definitions: no storage, no UI.
// Enforcement comes in 2.7.2 (storage layer) and its tests in 2.7.3; until then this is only data.
// Codes are stable identifiers (never translate or rename them). The Arabic text is the description shown to the owner.

export const PERMISSIONS = [
  { code: "dashboard.view", description: "عرض لوحة التحكم" },
  { code: "alerts.view", description: "عرض التنبيهات" },
  { code: "users.view", description: "عرض المستخدمين" },
  { code: "users.create", description: "إضافة مستخدم" },
  { code: "users.update", description: "تعديل بيانات المستخدم" },
  { code: "users.disable", description: "تعطيل المستخدم وإعادة تفعيله" },
  { code: "users.assign_roles", description: "تعيين أدوار المستخدمين" },
  { code: "roles.view", description: "عرض الأدوار والصلاحيات" },
  { code: "roles.manage", description: "تعديل الأدوار والصلاحيات" },
  { code: "settings.view", description: "عرض الإعدادات" },
  { code: "settings.manage", description: "تعديل الإعدادات وهوية الصيدلية" },
  { code: "products.view", description: "عرض المنتجات" },
  { code: "products.manage", description: "إضافة المنتجات وتعديلها وتعطيلها" },
  { code: "products.view_cost", description: "عرض سعر الشراء وهامش الربح" },
  { code: "categories.manage", description: "إدارة التصنيفات" },
  { code: "drugs.view", description: "عرض دليل الأدوية" },
  { code: "drugs.manage", description: "إدارة دليل الأدوية واستيراده" },
  { code: "inventory.view", description: "عرض أرصدة المخزون وحركاته" },
  { code: "inventory.adjust", description: "تسوية المخزون" },
  { code: "inventory.writeoff", description: "إعدام المنتهي والتالف" },
  { code: "inventory.count", description: "إجراء الجرد" },
  { code: "inventory.transfer", description: "تحويلات المخزون" },
  { code: "suppliers.view", description: "عرض الموردين" },
  { code: "suppliers.manage", description: "إدارة الموردين" },
  { code: "customers.view", description: "عرض العملاء" },
  { code: "customers.manage", description: "إدارة العملاء" },
  { code: "purchases.view", description: "عرض المشتريات" },
  { code: "purchases.create", description: "إنشاء فواتير وأوامر الشراء" },
  { code: "purchases.receive", description: "استلام البضاعة" },
  { code: "purchases.return", description: "مرتجعات الشراء" },
  { code: "purchases.void", description: "إلغاء مستندات الشراء" },
  { code: "sales.view", description: "عرض مبيعاته هو" },
  { code: "sales.view_all", description: "عرض مبيعات كل البائعين" },
  { code: "sales.create", description: "إجراء عمليات البيع" },
  { code: "sales.discount", description: "منح خصم عند البيع" },
  { code: "sales.return", description: "مرتجعات البيع" },
  { code: "sales.void", description: "إلغاء عمليات البيع" },
  { code: "shifts.open", description: "فتح الوردية" },
  { code: "shifts.close", description: "إقفال الوردية والصندوق" },
  { code: "cash.movements", description: "إيداع وسحب نقدي في الصندوق" },
  { code: "finance.view", description: "عرض الحسابات والقيود" },
  { code: "finance.manage", description: "السندات والمصروفات والإيرادات" },
  { code: "finance.journal", description: "قيود اليومية والتسويات" },
  { code: "finance.close_period", description: "إقفال الفترات المحاسبية" },
  { code: "reports.sales", description: "تقارير المبيعات" },
  { code: "reports.inventory", description: "تقارير المخزون" },
  { code: "reports.finance", description: "التقارير المالية" },
  { code: "reports.staff", description: "تقارير أداء الموظفين" },
  { code: "documents.print", description: "طباعة المستندات" },
  { code: "documents.export", description: "تصدير المستندات PDF وExcel" },
  { code: "data.export", description: "تصدير البيانات" },
  { code: "data.import", description: "استيراد البيانات" },
  { code: "backup.create", description: "إنشاء نسخة احتياطية" },
  { code: "backup.restore", description: "استعادة نسخة احتياطية" },
  { code: "license.view", description: "عرض حالة الترخيص" },
  { code: "license.manage", description: "تفعيل الترخيص وإدارته" },
  { code: "audit.view", description: "عرض سجل التدقيق" },
  { code: "ai.use", description: "استخدام الذكاء الاصطناعي والصوت" },
  { code: "ai.manage", description: "تفعيل الذكاء الاصطناعي أو تعطيله" },
  { code: "whatsapp.send", description: "إرسال رسائل واتساب" },
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number]["code"];

/** Same shape as AccessCatalog in @sis/db, so it can be passed to Storage directly. */
export interface AccessCatalog {
  permissions: readonly { code: string; description: string }[];
  roles: readonly {
    name: string;
    description: string;
    permissions: readonly string[];
    /**
     * true: every install adds the permissions missing from this role (the owner role).
     * false/absent: the permissions are given once, when the role is created, and the owner's later edits are kept.
     */
    alwaysComplete?: boolean;
  }[];
}

export interface RoleDefinition {
  /** Stored name: a stable identifier, not a display label. */
  name: string;
  description: string;
  permissions: readonly PermissionCode[];
  alwaysComplete?: boolean;
}

/** Stable role names. "owner" must stay equal to OWNER_ROLE_NAME of owner-setup.ts. */
export const ROLE_NAMES = {
  owner: "owner",
  manager: "manager",
  pharmacist: "pharmacist",
  cashier: "cashier",
  storekeeper: "storekeeper",
  accountant: "accountant",
} as const;

export const ALL_PERMISSION_CODES: readonly PermissionCode[] = PERMISSIONS.map((p) => p.code);

/** Held by the owner only: managing users and roles, licensing, restoring backups, closing periods. */
export const OWNER_ONLY_PERMISSIONS: readonly PermissionCode[] = [
  "users.create", "users.update", "users.disable", "users.assign_roles",
  "roles.manage", "license.manage", "backup.restore", "finance.close_period",
];

export const ROLE_DEFINITIONS: readonly RoleDefinition[] = [
  {
    name: ROLE_NAMES.owner,
    description: "مالك الصيدلية: كل الصلاحيات، ويحصل تلقائياً على أي صلاحية جديدة",
    permissions: ALL_PERMISSION_CODES,
    alwaysComplete: true,
  },
  {
    name: ROLE_NAMES.manager,
    description: "مدير: كل الصلاحيات عدا إدارة المستخدمين والأدوار والترخيص والاستعادة وإقفال الفترات",
    permissions: ALL_PERMISSION_CODES.filter((code) => !OWNER_ONLY_PERMISSIONS.includes(code)),
  },
  {
    name: ROLE_NAMES.pharmacist,
    description: "صيدلي: البيع والخصم والمرتجعات والجرد وخدمة العملاء",
    permissions: [
      "dashboard.view", "alerts.view", "products.view", "drugs.view", "inventory.view", "inventory.count",
      "customers.view", "customers.manage", "sales.view", "sales.create", "sales.discount", "sales.return",
      "shifts.open", "shifts.close", "documents.print", "reports.sales", "ai.use",
    ],
  },
  {
    name: ROLE_NAMES.cashier,
    description: "كاشير: البيع وفتح الوردية وإقفالها فقط",
    permissions: [
      "products.view", "drugs.view", "inventory.view", "customers.view",
      "sales.view", "sales.create", "shifts.open", "shifts.close", "documents.print",
    ],
  },
  {
    name: ROLE_NAMES.storekeeper,
    description: "أمين مخزن: المنتجات والمخزون والجرد والتحويلات واستلام المشتريات",
    permissions: [
      "dashboard.view", "alerts.view", "products.view", "products.manage", "products.view_cost", "categories.manage",
      "drugs.view", "inventory.view", "inventory.adjust", "inventory.writeoff", "inventory.count", "inventory.transfer",
      "suppliers.view", "purchases.view", "purchases.create", "purchases.receive", "purchases.return",
      "documents.print", "reports.inventory",
    ],
  },
  {
    name: ROLE_NAMES.accountant,
    description: "محاسب: الحسابات والسندات والتقارير المالية والتصدير، دون إقفال الفترات",
    permissions: [
      "dashboard.view", "alerts.view", "products.view", "products.view_cost", "inventory.view",
      "suppliers.view", "suppliers.manage", "customers.view", "customers.manage", "purchases.view",
      "sales.view", "sales.view_all", "finance.view", "finance.manage", "finance.journal",
      "reports.sales", "reports.inventory", "reports.finance", "documents.print", "documents.export", "data.export",
    ],
  },
];

export const DEFAULT_ACCESS_CATALOG: AccessCatalog = { permissions: PERMISSIONS, roles: ROLE_DEFINITIONS };

const KNOWN = new Set<string>(ALL_PERMISSION_CODES);

export const isPermissionCode = (value: unknown): value is PermissionCode => typeof value === "string" && KNOWN.has(value);

/** The permissions a role gets when it is created. Unknown role names give an empty list. */
export function defaultPermissionsOfRole(roleName: string): readonly PermissionCode[] {
  return ROLE_DEFINITIONS.find((role) => role.name === roleName)?.permissions ?? [];
}

/** Pure check. `granted` is what the user's roles give (resolved by the storage layer in 2.7.2). Unknown codes are never granted. */
export function hasPermission(granted: ReadonlySet<string> | readonly string[], code: PermissionCode): boolean {
  return "has" in granted ? granted.has(code) : granted.includes(code);
}
