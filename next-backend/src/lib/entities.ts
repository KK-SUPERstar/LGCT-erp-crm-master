/**
 * 实体元数据：表名、可写字段、可排序字段、搜索字段、权限模块。
 * 与旧版 models/utils 的 routesList + models 定义对齐。
 */

export interface EntityMeta {
  /** 表名 */
  table: string;
  /** 可写字段白名单（create/update 时过滤） */
  writable: string[];
  /** 允许排序的字段 */
  sortable: string[];
  /** 搜索字段（ILIKE） */
  searchable: string[];
  /** 权限模块（ENTITY_MODULE） */
  module: string;
  /**
   * 引用字段声明：列表/详情返回时把这些 ID 字段补成 { _id, name, ... } 对象，
   * 前端可直接读 row.client.name / row.supplier.name / row.product.name。
   */
  refs?: Record<string, { table: string; label: string; as?: string }>;
  /** 创建时自动生成编号：column 为目标列，prefix/width 决定格式（如 GYS0001） */
  autoCode?: { column: string; prefix: string; width: number };
  /** 创建必填字段（trim 后非空），缺失返回 400（安全测试 P2-09） */
  required?: string[];
}

export const ENTITIES: Record<string, EntityMeta> = {
  client: {
    table: 'clients',
    writable: ['name', 'phone', 'country', 'address', 'email', 'enabled', 'assigned', 'creditLimit', 'creditDays', 'createdBy'],
    sortable: ['name', 'created', 'updated'],
    searchable: ['name', 'phone', 'email'],
    module: 'customer',
    required: ['name'],
  },
  supplier: {
    table: 'suppliers',
    writable: ['name', 'contact', 'phone', 'email', 'address', 'description', 'createdBy'],
    /** 创建时自动生成的业务编号，如 GYS0001 */
    autoCode: { column: 'code', prefix: 'GYS', width: 4 },
    sortable: ['code', 'name', 'created', 'updated'],
    searchable: ['code', 'name', 'phone', 'email'],
    module: 'purchase',
    required: ['name'],
  },
  supplierprice: {
    table: 'supplierprices',
    writable: ['supplier', 'product', 'costPrice', 'retailPrice', 'description', 'auditStatus', 'createdBy'],
    sortable: ['created', 'updated'],
    searchable: [],
    module: 'purchase',
    refs: {
      supplier: { table: 'suppliers', label: 'name' },
      product: { table: 'products', label: 'name' },
    },
  },
  paymentmode: {
    table: 'paymentmodes',
    writable: ['name', 'description', 'isDefault', 'enabled', 'createdBy'],
    sortable: ['name', 'created'],
    searchable: ['name'],
    module: 'finance',
    required: ['name'],
  },
  taxes: {
    table: 'taxes',
    writable: ['taxName', 'taxValue', 'isDefault', 'enabled', 'createdBy'],
    sortable: ['taxName', 'created'],
    searchable: ['taxName'],
    module: 'finance',
    required: ['taxName'],
  },
  pricechange: {
    table: 'pricechanges',
    writable: ['product', 'productName', 'field', 'oldValue', 'newValue', 'source', 'reason', 'operator'],
    sortable: ['created'],
    searchable: ['productName', 'reason'],
    module: 'product',
    refs: {
      product: { table: 'products', label: 'name' },
    },
  },
  expense: {
    table: 'expenses',
    writable: ['category', 'date', 'amount', 'method', 'ref', 'description', 'createdBy'],
    sortable: ['date', 'amount', 'created'],
    searchable: ['category', 'ref', 'description'],
    module: 'finance',
  },
  otherincome: {
    table: 'otherincomes',
    writable: ['category', 'date', 'amount', 'method', 'ref', 'description', 'createdBy'],
    sortable: ['date', 'amount', 'created'],
    searchable: ['category', 'ref', 'description'],
    module: 'finance',
  },
  product: {
    table: 'products',
    writable: ['name', 'barcode', 'category', 'unit', 'supplier', 'unitPrice', 'costPrice', 'retailPrice', 'minStock', 'maxStock', 'moq', 'packSize', 'leadTimeDays', 'safetyStock', 'description', 'auditStatus', 'createdBy'],
    sortable: ['name', 'barcode', 'stock', 'created'],
    searchable: ['name', 'barcode', 'category'],
    module: 'product',
    refs: {
      supplier: { table: 'suppliers', label: 'name' },
    },
  },
  inventory: {
    table: 'inventories',
    writable: ['product', 'type', 'quantity', 'unitCost', 'date', 'note', 'sourceType', 'sourceId', 'sourceNumber', 'warehouse', 'batch', 'expiryDate', 'createdBy'],
    sortable: ['date', 'quantity', 'created'],
    searchable: ['note'],
    module: 'inventory',
    refs: {
      product: { table: 'products', label: 'name' },
      createdBy: { table: 'admins', label: 'name' },
    },
  },
  warehouse: {
    table: 'warehouses',
    writable: ['name', 'code', 'isDefault', 'createdBy'],
    sortable: ['name', 'created', 'updated'],
    searchable: ['name', 'code'],
    module: 'inventory',
  },
  reservation: {
    table: 'reservations',
    writable: ['product', 'warehouse', 'quantity', 'type', 'batch', 'note', 'sourceType', 'sourceId', 'ttlMinutes'],
    sortable: ['created'],
    searchable: ['batch', 'note'],
    module: 'inventory',
    refs: {
      product: { table: 'products', label: 'name' },
    },
  },
  invoice: {
    table: 'invoices',
    writable: ['number', 'year', 'client', 'date', 'expiredDate', 'items', 'taxRate', 'subTotal', 'taxTotal', 'total', 'currency', 'discount', 'notes', 'status', 'createdBy'],
    sortable: ['number', 'date', 'total', 'created'],
    searchable: ['number'],
    module: 'invoice',
    refs: {
      client: { table: 'clients', label: 'name' },
    },
  },
  payment: {
    table: 'payments',
    writable: ['number', 'client', 'invoice', 'sale', 'date', 'amount', 'paymentMode', 'currency', 'ref', 'description', 'createdBy'],
    sortable: ['number', 'date', 'amount', 'created'],
    searchable: ['ref', 'description'],
    module: 'finance',
    refs: {
      client: { table: 'clients', label: 'name' },
      invoice: { table: 'invoices', label: 'number' },
      sale: { table: 'sales', label: 'number' },
      paymentMode: { table: 'paymentmodes', label: 'name' },
    },
  },
  paymentout: {
    table: 'paymentouts',
    writable: ['supplier', 'purchase', 'payToName', 'date', 'amount', 'method', 'ref', 'description', 'createdBy'],
    sortable: ['date', 'amount', 'created'],
    searchable: ['payToName', 'ref', 'description'],
    module: 'finance',
    refs: {
      supplier: { table: 'suppliers', label: 'name' },
      purchase: { table: 'purchases', label: 'number' },
    },
  },
  quote: {
    table: 'quotes',
    writable: ['number', 'client', 'date', 'items', 'totalAmount', 'validType', 'validFrom', 'validTo', 'status', 'note', 'createdBy'],
    sortable: ['number', 'date', 'totalAmount', 'created'],
    searchable: ['number'],
    module: 'invoice',
    refs: {
      client: { table: 'clients', label: 'name' },
    },
  },
  purchase: {
    table: 'purchases',
    writable: ['number', 'supplier', 'date', 'items', 'totalAmount', 'note', 'status', 'auditStatus', 'expectedDate', 'leadDays', 'createdBy'],
    sortable: ['number', 'date', 'totalAmount', 'created'],
    searchable: ['number'],
    module: 'purchase',
    refs: {
      supplier: { table: 'suppliers', label: 'name' },
    },
  },
  purchasereturn: {
    table: 'purchasereturns',
    writable: ['number', 'supplier', 'purchase', 'date', 'items', 'totalAmount', 'note', 'createdBy'],
    sortable: ['number', 'date', 'totalAmount', 'created'],
    searchable: ['number'],
    module: 'purchase',
    refs: {
      supplier: { table: 'suppliers', label: 'name' },
      purchase: { table: 'purchases', label: 'number' },
    },
  },
  sale: {
    table: 'sales',
    writable: ['number', 'client', 'date', 'items', 'totalAmount', 'totalCost', 'grossProfit', 'note', 'status', 'priority', 'createdBy'],
    sortable: ['number', 'date', 'totalAmount', 'created'],
    searchable: ['number'],
    module: 'sale',
    refs: {
      client: { table: 'clients', label: 'name' },
      createdBy: { table: 'admins', label: 'name' },
    },
  },
  salesreturn: {
    table: 'salesreturns',
    writable: ['number', 'client', 'sale', 'date', 'items', 'totalAmount', 'totalCost', 'reason', 'status', 'createdBy'],
    sortable: ['number', 'date', 'totalAmount', 'created'],
    searchable: ['number'],
    module: 'sale',
    refs: {
      client: { table: 'clients', label: 'name' },
      sale: { table: 'sales', label: 'number' },
    },
  },
  opportunity: {
    table: 'opportunities',
    writable: ['client', 'name', 'stage', 'amount', 'probability', 'expectedDate', 'owner', 'source', 'note', 'lostReason', 'stageChangedAt', 'createdBy'],
    sortable: ['name', 'amount', 'expectedDate', 'stageChangedAt', 'created'],
    searchable: ['name', 'owner', 'source'],
    module: 'customer',
    refs: {
      client: { table: 'clients', label: 'name' },
    },
  },
  opportunitynote: {
    table: 'opportunitynotes',
    writable: [
      'opportunity',
      'client',
      'type',
      'content',
      'result',
      'nextAction',
      'nextDate',
      'owner',
      'date',
      'createdBy',
    ],
    sortable: ['date', 'created'],
    searchable: ['content', 'result', 'owner'],
    module: 'customer',
    refs: {
      opportunity: { table: 'opportunities', label: 'name' },
      client: { table: 'clients', label: 'name' },
    },
  },
};
