import 'package:material_ui/material_ui.dart';

import 'format.dart';
import 'theme.dart';

Map<String, dynamic> financeMap(dynamic value) {
  if (value is Map<String, dynamic>) return value;
  if (value is Map) return value.cast<String, dynamic>();
  return const <String, dynamic>{};
}

List<Map<String, dynamic>> financeRows(dynamic value) {
  if (value is! List) return const [];
  return value
      .whereType<Map>()
      .map((row) => row.cast<String, dynamic>())
      .toList();
}

String financeText(dynamic value, {String fallback = '—'}) {
  if (value == null) return fallback;
  if (value is String) return value.trim().isEmpty ? fallback : value;
  return value.toString();
}

/// 单据号在 pg numeric 字段里常返回 `331.0000`，展示时去掉无意义小数。
String financeNumberText(dynamic value, {String fallback = '—'}) {
  final text = financeText(value, fallback: fallback);
  final match = RegExp(r'^(\d+)\.0+$').firstMatch(text);
  return match?.group(1) ?? text;
}

double financeNum(dynamic value, [double fallback = 0]) {
  if (value is num) return value.toDouble();
  return double.tryParse((value ?? '').toString()) ?? fallback;
}

int financeInt(dynamic value, [int fallback = 0]) {
  if (value is int) return value;
  if (value is num) return value.toInt();
  return int.tryParse((value ?? '').toString()) ?? fallback;
}

String financeDay(dynamic value, {String fallback = '—'}) {
  final raw = (value ?? '').toString();
  final date = DateTime.tryParse(raw)?.toLocal();
  return date == null ? fallback : formatDay(date);
}

String financeDateTime(dynamic value, {String fallback = '—'}) {
  final raw = (value ?? '').toString();
  final date = DateTime.tryParse(raw)?.toLocal();
  return date == null ? fallback : formatDate(date);
}

String financeLabel(String key) {
  return const <String, String>{
        'partyName': '往来单位',
        'partyType': '类型',
        'clientName': '客户',
        'supplierName': '供应商',
        'receivable': '应收',
        'payable': '应付',
        'balance': '余额',
        'date': '日期',
        'inflow': '流入',
        'outflow': '流出',
        'net': '净额',
        'salesRevenue': '销售收入',
        'salesCost': '销售成本',
        'grossProfit': '销售毛利',
        'otherIncome': '其他收入',
        'expenses': '费用支出',
        'netProfit': '净利润',
        'invoiceRevenue': '发票收入',
        'estimatedCostCount': '估算成本单据',
        'assets': '资产',
        'cash': '现金',
        'inventory': '库存',
        'total': '合计',
        'liabilities': '负债',
        'equity': '所有者权益',
        'customer': '客户',
        'supplier': '供应商',
        'amount': '金额',
        'description': '说明',
        'number': '单号',
        '_id': 'ID',
        'converted': '转换来源',
        'items': '明细',
      }[key] ??
      key;
}

bool financeLooksNumeric(String key) => RegExp(
  r'amount|total|price|cost|balance|profit|payable|receivable|value|income|expense|cash|inventory|equity|count',
  caseSensitive: false,
).hasMatch(key);

class FinanceListPayload {
  const FinanceListPayload({
    required this.rows,
    required this.count,
    required this.page,
    required this.size,
  });

  final List<Map<String, dynamic>> rows;
  final int count;
  final int page;
  final int size;

  int get totalPages {
    if (count <= 0) return 1;
    return (count / size).ceil().clamp(1, 9999);
  }

  factory FinanceListPayload.fromJson(
    Map<String, dynamic> json, {
    required int page,
    required int size,
  }) {
    final pagination = financeMap(json['pagination']);
    final rows = financeRows(json['result']);
    return FinanceListPayload(
      rows: rows,
      count: pagination.isEmpty
          ? rows.length
          : financeInt(pagination['count'], rows.length),
      page: financeInt(pagination['page'], page),
      size: financeInt(pagination['size'], size),
    );
  }
}

enum FinanceTone { neutral, brand, ok, warn, bad }

Color financeToneColor(FinanceTone tone) => switch (tone) {
  FinanceTone.brand => AppColors.brand,
  FinanceTone.ok => AppColors.success,
  FinanceTone.warn => AppColors.warning,
  FinanceTone.bad => AppColors.danger,
  FinanceTone.neutral => AppColors.muted,
};

Color financeToneSoft(FinanceTone tone) => switch (tone) {
  FinanceTone.brand => AppColors.brandSoft,
  FinanceTone.ok => AppColors.successSoft,
  FinanceTone.warn => AppColors.warningSoft,
  FinanceTone.bad => AppColors.dangerSoft,
  FinanceTone.neutral => AppColors.surfaceAlt,
};

class FinanceModuleHeader extends StatelessWidget {
  const FinanceModuleHeader({
    super.key,
    required this.title,
    required this.subtitle,
    this.count,
    this.actions = const [],
  });

  final String title;
  final String subtitle;
  final int? count;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Text(title, style: AppText.sectionTitle),
        if (count != null) ...[
          const SizedBox(width: 9),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(
              '$count 笔',
              style: const TextStyle(
                fontSize: 10.5,
                color: AppColors.brand,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            subtitle,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
          ),
        ),
        if (actions.isNotEmpty) ...[
          const SizedBox(width: 10),
          ...actions,
        ],
      ],
    );
  }
}

class FinanceMetricSpec {
  const FinanceMetricSpec({
    required this.label,
    required this.value,
    this.hint = '',
    this.tone = FinanceTone.brand,
    this.icon = Icons.analytics_outlined,
  });

  final String label;
  final String value;
  final String hint;
  final FinanceTone tone;
  final IconData icon;
}

class FinanceMetricCard extends StatelessWidget {
  const FinanceMetricCard({super.key, required this.spec});

  final FinanceMetricSpec spec;

  @override
  Widget build(BuildContext context) {
    final color = financeToneColor(spec.tone);
    final soft = financeToneSoft(spec.tone);
    return Container(
      height: 88,
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 11),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      child: Row(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: soft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Icon(spec.icon, size: 18, color: color),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  spec.label,
                  style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
                ),
                const SizedBox(height: 2),
                Text(
                  spec.value,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: color,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                if (spec.hint.isNotEmpty) ...[
                  const SizedBox(height: 1),
                  Text(
                    spec.hint,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class FinanceMetricStrip extends StatelessWidget {
  const FinanceMetricStrip({super.key, required this.metrics});

  final List<FinanceMetricSpec> metrics;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        for (var i = 0; i < metrics.length; i++) ...[
          if (i > 0) const SizedBox(width: 10),
          Expanded(child: FinanceMetricCard(spec: metrics[i])),
        ],
      ],
    );
  }
}

class FinancePill extends StatelessWidget {
  const FinancePill({
    super.key,
    required this.text,
    this.tone = FinanceTone.neutral,
    this.icon,
  });

  final String text;
  final FinanceTone tone;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final color = financeToneColor(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: financeToneSoft(tone),
        borderRadius: BorderRadius.circular(5),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 12, color: color),
            const SizedBox(width: 3),
          ],
          Text(
            text,
            style: TextStyle(
              fontSize: 10.5,
              color: color,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class FinanceFieldTile extends StatelessWidget {
  const FinanceFieldTile({
    super.key,
    required this.label,
    required this.value,
    this.valueColor,
    this.wide = false,
  });

  final String label;
  final String value;
  final Color? valueColor;
  final bool wide;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: wide ? double.infinity : null,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(7),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontSize: 10, color: AppColors.faint)),
          const SizedBox(height: 3),
          Text(
            value,
            style: TextStyle(
              fontSize: 12.5,
              color: valueColor ?? AppColors.ink,
              fontWeight: FontWeight.w600,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class FinanceChip extends StatelessWidget {
  const FinanceChip({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.count,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final int? count;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(7),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: selected ? AppColors.brandSoft : AppColors.surfaceAlt,
          borderRadius: BorderRadius.circular(7),
          border: Border.all(
            color: selected ? const Color(0xFFC9DAF7) : AppColors.borderSoft,
          ),
        ),
        child: Text(
          count == null ? label : '$label · $count',
          style: TextStyle(
            fontSize: 11.5,
            color: selected ? AppColors.brand : AppColors.ink2,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
          ),
        ),
      ),
    );
  }
}

class FinanceEmpty extends StatelessWidget {
  const FinanceEmpty({
    super.key,
    required this.title,
    this.description = '',
    this.loading = false,
    this.icon = Icons.inbox_outlined,
  });

  final String title;
  final String description;
  final bool loading;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    if (loading) {
      return const Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(strokeWidth: 2.2),
        ),
      );
    }
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 30, color: AppColors.faint),
            const SizedBox(height: 8),
            Text(
              title,
              textAlign: TextAlign.center,
              style: const TextStyle(
                fontSize: 13,
                color: AppColors.ink2,
                fontWeight: FontWeight.w600,
              ),
            ),
            if (description.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                description,
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 11, color: AppColors.faint),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class FinancePager extends StatelessWidget {
  const FinancePager({
    super.key,
    required this.page,
    required this.totalPages,
    required this.size,
    required this.onPrev,
    required this.onNext,
    required this.onSize,
    this.left,
  });

  final int page;
  final int totalPages;
  final int size;
  final VoidCallback? onPrev;
  final VoidCallback? onNext;
  final ValueChanged<int> onSize;
  final Widget? left;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 42,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: [
          if (left != null) left!,
          const Spacer(),
          IconButton(
            tooltip: '上一页',
            onPressed: onPrev,
            iconSize: 17,
            visualDensity: VisualDensity.compact,
            icon: const Icon(Icons.chevron_left_rounded),
          ),
          Text(
            '$page / $totalPages',
            style: const TextStyle(
              fontSize: 11,
              color: AppColors.muted,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
          IconButton(
            tooltip: '下一页',
            onPressed: onNext,
            iconSize: 17,
            visualDensity: VisualDensity.compact,
            icon: const Icon(Icons.chevron_right_rounded),
          ),
          const SizedBox(width: 6),
          PopupMenuButton<int>(
            tooltip: '每页条数',
            initialValue: size,
            onSelected: onSize,
            itemBuilder: (context) => const [
              PopupMenuItem(value: 10, child: Text('每页 10 条')),
              PopupMenuItem(value: 20, child: Text('每页 20 条')),
              PopupMenuItem(value: 50, child: Text('每页 50 条')),
            ],
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              decoration: BoxDecoration(
                border: Border.all(color: AppColors.border),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    '$size 条',
                    style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
                  ),
                  const Icon(
                    Icons.keyboard_arrow_down_rounded,
                    size: 15,
                    color: AppColors.faint,
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class FinancePane extends StatelessWidget {
  const FinancePane({super.key, required this.child, this.padding});

  final Widget child;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      clipBehavior: Clip.antiAlias,
      padding: padding,
      child: child,
    );
  }
}

class FinanceTableHeader extends StatelessWidget {
  const FinanceTableHeader({super.key, required this.cells, this.flex = const []});

  final List<String> cells;
  final List<int> flex;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 36,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: [
          for (var i = 0; i < cells.length; i++)
            Expanded(
              flex: i < flex.length ? flex[i] : 1,
              child: Text(
                cells[i],
                style: const TextStyle(
                  fontSize: 10.5,
                  color: AppColors.muted,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class FinanceDialogShell extends StatelessWidget {
  const FinanceDialogShell({
    super.key,
    required this.title,
    required this.subtitle,
    required this.child,
    this.width = 520,
    this.footer,
  });

  final String title;
  final String subtitle;
  final Widget child;
  final double width;
  final Widget? footer;

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.surface,
      insetPadding: const EdgeInsets.symmetric(horizontal: 40, vertical: 28),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      clipBehavior: Clip.antiAlias,
      child: SizedBox(
        width: width,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 12, 13),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                            color: AppColors.ink,
                          ),
                        ),
                        if (subtitle.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(
                            subtitle,
                            style: const TextStyle(
                              fontSize: 10.5,
                              color: AppColors.faint,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close_rounded, size: 19),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 560),
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
                child: child,
              ),
            ),
            if (footer != null) ...[
              const Divider(height: 1),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 14),
                child: footer!,
              ),
            ],
          ],
        ),
      ),
    );
  }
}
