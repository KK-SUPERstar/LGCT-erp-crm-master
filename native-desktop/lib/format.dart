import 'package:intl/intl.dart';

final _money = NumberFormat.currency(
  locale: 'zh_CN',
  symbol: '¥',
  decimalDigits: 2,
);
final _qty = NumberFormat('#,##0.####');
final _int = NumberFormat('#,##0');
final _date = DateFormat('yyyy-MM-dd HH:mm');
final _day = DateFormat('yyyy-MM-dd');
final _shortDate = DateFormat('MM-dd HH:mm');

String formatMoney(num value) => _money.format(value);

String formatQty(num value) => _qty.format(value);

String formatInt(num value) => _int.format(value);

String formatDate(DateTime value) => _date.format(value);

String formatDay(DateTime value) => _day.format(value);

String formatShortDate(DateTime value) => _shortDate.format(value);

String sourceLabel(String sourceType) {
  return switch (sourceType) {
    'purchase' => '采购入库',
    'purchaseReturn' => '采购退货',
    'sale' => '销售出库',
    'saleReturn' => '销售退货',
    'opening' => '期初建账',
    'manual' => '手工调整',
    _ => sourceType.isEmpty ? '未知来源' : sourceType,
  };
}
