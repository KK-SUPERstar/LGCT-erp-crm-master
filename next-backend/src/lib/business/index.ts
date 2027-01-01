/**
 * 定制业务逻辑分发：entity/action -> 处理函数。
 * 未匹配的走通用 CRUD。
 */
import type { NextResponse } from 'next/server';
import type { Ctx } from '@/lib/http/crudHandler';

import * as sale from './sale';
import * as purchase from './purchase';
import * as payment from './payment';
import * as paymentGateway from './payment-gateway';
import * as paymentout from './paymentout';
import * as purchasereturn from './purchasereturn';
import * as salesreturn from './salesreturn';
import * as quote from './quote';
import * as product from './product';
import * as pricing from './pricing';
import * as inventory from './inventory';
import * as finance from './finance';
import * as supplierprice from './supplierprice';
import * as invoice from './invoice';
import * as approval from './approval';
import * as client from './client';
import * as supplier from './supplier';
import * as reservation from './reservation';
import * as match from './match';
import * as ncr from './ncr';
import * as inspection from './inspection';
import * as creditnote from './creditnote';
import * as creditapproval from './creditapproval';
import * as allocation from './allocation';

type Handler = (ctx: Ctx) => Promise<NextResponse>;

const MAP: Record<string, Record<string, Handler>> = {
  sale: {
    create: sale.create,
    delete: sale.remove,
    analytics: sale.analytics,
    receivables: sale.receivables,
    deliveryList: sale.deliveryList,
    deliveryDetail: sale.deliveryDetail,
    priceAudit: sale.priceAudit,
    auditDetail: sale.auditDetail,
    receivable: sale.receivable,
    settlements: sale.settlements,
    delivery: sale.delivery,
    cancel: sale.cancel,
    confirm: sale.confirm,
    allocate: allocation.allocate,
    allocations: allocation.allocations,
  },
  purchase: {
    create: purchase.create,
    delete: purchase.remove,
    audit: purchase.audit,
    place: purchase.place,
    receive: purchase.receive,
    payables: purchase.payables,
    ledger: purchase.ledger,
    replenish: purchase.replenish,
    analytics: purchase.analytics,
    detail: purchase.detail,
  },
  payment: {
    create: payment.create,
    delete: payment.remove,
    gateway: paymentGateway.gateway,
  },
  invoice: {
    create: invoice.create,
    update: invoice.update,
  },
  paymentout: {
    create: paymentout.create,
    delete: paymentout.remove,
  },
  purchasereturn: {
    create: purchasereturn.create,
    delete: purchasereturn.remove,
    list: purchasereturn.list,
    eligible: purchasereturn.eligible,
  },
  salesreturn: {
    create: salesreturn.create,
    finance: salesreturn.finance,
    delete: salesreturn.remove,
  },
  quote: {
    create: quote.create,
    review: quote.review,
    convert: quote.convert,
  },
  supplierprice: {
    create: supplierprice.create,
    review: supplierprice.review,
  },
  product: {
    create: product.create,
    update: product.update,
    review: product.review,
    submitPrice: product.submitPrice,
    stockAlert: product.stockAlert,
    delete: product.remove,
    bulkCreate: product.bulkCreate,
    replenish: product.replenish,
    'replenish-net': product.replenishNet,
    'reorder-point': product.reorderPoint,
    'replenish-convert': product.replenishConvert,
  },
  pricing: {
    save: pricing.save,
    adjust: pricing.adjust,
  },
  inventory: {
    create: inventory.create,
    bulkCreate: inventory.bulkCreate,
    availability: inventory.availability,
    atp: inventory.atp,
    'batch-pick': inventory.batchPick,
    fefo: inventory.fefo,
    fifo: inventory.fifo,
    balance: inventory.balance,
  },
  reservation: {
    create: reservation.create,
    cancel: reservation.cancel,
    release: reservation.release,
    list: reservation.list,
    convert: reservation.convert,
    expire: reservation.expire,
    audits: reservation.audits,
  },
  finance: {
    analytics: finance.analytics,
  },
  approval: {
    list: approval.list,
    decide: approval.decide,
  },
  client: {
    delete: client.remove,
    credit: client.credit,
    'credit-exposure': client.exposure,
  },
  supplier: {
    delete: supplier.remove,
  },
  supplierinvoice: {
    create: match.createInvoice,
    list: match.list,
    match: match.match,
  },
  ncl: {
    create: ncr.create,
    list: ncr.list,
    review: ncr.review,
    stats: ncr.supplierStats,
  },
  inspection: {
    create: inspection.create,
    list: inspection.list,
    judge: inspection.judge,
  },
  creditnote: {
    list: creditnote.list,
    void: creditnote.voidNote,
  },
  creditapproval: {
    list: creditapproval.list,
  },
};

export function customHandlers(entity: string, action: string): Handler | undefined {
  return MAP[entity]?.[action];
}
