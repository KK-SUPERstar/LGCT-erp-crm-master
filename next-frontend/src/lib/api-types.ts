// 自动生成，请勿手改。
// 来源：openapi/openapi.json
// 重新生成：node scripts/gen-types.js

export type EntityName = "client" | "supplier" | "supplierprice" | "paymentmode" | "taxes" | "pricechange" | "expense" | "otherincome" | "product" | "inventory" | "invoice" | "payment" | "paymentout" | "quote" | "purchase" | "purchasereturn" | "sale" | "salesreturn" | "opportunity" | "opportunitynote";

export type CrudAction = "list" | "listAll" | "read" | "create" | "update" | "delete" | "search" | "filter" | "summary" | "bulkCreate" | "mail" | "convert" | "audit" | "review" | "receive" | "priceAudit" | "submitPrice" | "finance" | "delivery" | "settle" | "receipt" | "save" | "adjust";

export type ModuleName = "dashboard" | "customer" | "invoice" | "sale" | "finance" | "product" | "inventory" | "purchase" | "settings" | "staff";

export interface Pagination {
  "page": number;
  "count": number;
  "size": number;
}

export interface EntityRef {
  "_id"?: string;
  "name"?: string;
  "number"?: string;
}

export interface SaleItemInput {
  "product"?: string;
  "barcode"?: string;
  "quantity": number;
  "price": number;
}

export interface SaleItem {
  "product"?: string;
  "barcode"?: string;
  "name"?: string;
  "quantity"?: number;
  "price"?: number;
  "costPrice"?: number;
  "amount"?: number;
}

export interface InventoryItemInput {
  "barcode": string;
  "quantity": number;
  "name"?: string;
  "costPrice"?: number;
  "retailPrice"?: number;
}

export interface Sale {
  "_id"?: string;
  "number"?: string;
  "client"?: EntityRef;
  "date"?: string;
  "items"?: Array<SaleItem>;
  "totalAmount"?: number;
  "totalCost"?: number;
  "grossProfit"?: number;
  "paidAmount"?: number;
  "settledAmount"?: number;
  "paymentStatus"?: "unpaid" | "partially" | "paid";
  "settlementStatus"?: "open" | "partial" | "settled";
  "receivableStatus"?: "pending" | "confirmed" | "rejected";
  "deliveryStatus"?: "pending" | "confirmed";
  "status"?: "confirmed" | "cancelled";
}

export interface Product {
  "_id"?: string;
  "name"?: string;
  "barcode"?: string;
  "stock"?: number;
  "costPrice"?: number;
  "retailPrice"?: number;
  "image"?: string;
}

export interface Me {
  "_id"?: string;
  "name"?: string;
  "email"?: string;
  "role"?: string;
  "permissions"?: Array<string>;
  "modules"?: Array<ModuleName>;
}

export interface LoginResult {
  "_id"?: string;
  "name"?: string;
  "email"?: string;
  "role"?: string;
  "token"?: string;
  "modules"?: Array<ModuleName>;
  "maxAge"?: number | null;
}

export interface BulkFailure {
  "row"?: number;
  "barcode"?: string;
  "reason"?: string;
}

export interface BulkResult {
  "successCount"?: number;
  "failCount"?: number;
  "autoCreatedProducts"?: number;
  "partial"?: boolean;
  "failures"?: Array<BulkFailure>;
}

export interface ErrorResponse {
  "success": false;
  "result"?: Record<string, unknown> | null;
  "message": string;
  "jwtExpired"?: boolean;
}

/** 通用 API 响应包络：{ success, result, message, ... } */
export interface ApiEnvelope<T> {
  success: boolean;
  result: T | null;
  message: string;
  partial?: boolean;
}
