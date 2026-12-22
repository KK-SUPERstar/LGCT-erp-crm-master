import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'theme.dart';

Future<MutationResult?> showFinanceSaleAuditSheet(
  BuildContext context, {
  required AppController controller,
  required String saleId,
}) {
  return showGeneralDialog<MutationResult>(
    context: context,
    barrierDismissible: false,
    barrierLabel: '关闭销售单审核',
    barrierColor: const Color(0x990B1B33),
    transitionDuration: const Duration(milliseconds: 180),
    pageBuilder: (context, animation, secondaryAnimation) {
      return Center(
        child: Material(
          color: Colors.transparent,
          child: _SaleAuditSheet(controller: controller, saleId: saleId),
        ),
      );
    },
    transitionBuilder: (context, animation, secondaryAnimation, child) {
      final curved = CurvedAnimation(
        parent: animation,
        curve: Curves.easeOutCubic,
      );
      return FadeTransition(
        opacity: curved,
        child: ScaleTransition(
          scale: Tween<double>(begin: 0.985, end: 1).animate(curved),
          child: child,
        ),
      );
    },
  );
}

class _AuditLine {
  _AuditLine(this.data) {
    final quantity = financeNum(data['quantity']);
    final price = financeNum(data['price']);
    quantityController = TextEditingController(text: formatQty(quantity));
    priceController = TextEditingController(text: price.toStringAsFixed(2));
    quantityController.addListener(_notify);
    priceController.addListener(_notify);
  }

  final Map<String, dynamic> data;
  late final TextEditingController quantityController;
  late final TextEditingController priceController;
  VoidCallback _notify = () {};

  String get productId => financeText(data['product']);
  String get productName =>
      financeText(data['productName'], fallback: financeText(data['name']));
  String get barcode => financeText(data['barcode']);
  double get availableStock => financeNum(data['stock']);
  double get rawStock => financeNum(data['rawStock']);
  double get occupied => financeNum(data['occupied']);
  double get retailPrice => financeNum(data['retailPrice']);
  double get costPrice => financeNum(data['costPrice']);
  double get quantity => double.tryParse(quantityController.text.trim()) ?? 0;
  double get price => double.tryParse(priceController.text.trim()) ?? 0;
  double get subtotal => quantity * price;
  double get diffRetail => price - retailPrice;
  double get diffPercent =>
      retailPrice <= 0 ? 0 : (diffRetail / retailPrice) * 100;
  bool get overStock => quantity > availableStock + 0.0001;
  bool get belowCost => price < costPrice - 0.0001;
  bool get quantityInvalid => quantity <= 0;
  bool get priceInvalid => price < 0;

  String get stockLabel {
    final occupiedText = occupied > 0 ? '，含本单预占 ${formatQty(occupied)}' : '';
    return '${formatQty(availableStock)}（账面 ${formatQty(rawStock)}$occupiedText）';
  }

  void attach(VoidCallback notify) {
    _notify = notify;
  }

  void resetPrice() {
    priceController.text = retailPrice.toStringAsFixed(2);
  }

  Map<String, dynamic> toPayload() => {
    'product': productId,
    'quantity': quantity,
    'price': price,
    'barcode': barcode,
    'costPrice': costPrice,
  };

  void dispose() {
    quantityController.dispose();
    priceController.dispose();
  }
}

class _SaleAuditSheet extends StatefulWidget {
  const _SaleAuditSheet({required this.controller, required this.saleId});

  final AppController controller;
  final String saleId;

  @override
  State<_SaleAuditSheet> createState() => _SaleAuditSheetState();
}

class _SaleAuditSheetState extends State<_SaleAuditSheet> {
  Map<String, dynamic> _sale = const {};
  List<_AuditLine> _lines = const [];
  final TextEditingController _note = TextEditingController();
  bool _loading = true;
  bool _saving = false;
  String _error = '';

  bool get _canAudit => widget.controller.canAction('approve');

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _note.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'sale/auditDetail/${widget.saleId}',
      );
      final sale = financeMap(json['result']);
      final items = financeRows(sale['auditItems']);
      final lines = items.map(_AuditLine.new).toList();
      for (final line in lines) {
        line.attach(_onLineChanged);
      }
      if (!mounted) {
        for (final line in lines) {
          line.dispose();
        }
        return;
      }
      for (final line in _lines) {
        line.dispose();
      }
      setState(() {
        _sale = sale;
        _lines = lines;
        _note.text = financeText(sale['priceAuditNote'], fallback: '');
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  void _onLineChanged() {
    if (mounted) setState(() {});
  }

  double get _newTotal => _lines.fold(0, (sum, line) => sum + line.subtotal);

  double get _newCost => _lines.fold(
    0,
    (sum, line) => sum + line.quantity * line.costPrice,
  );

  double get _newProfit => _newTotal - _newCost;

  double get _oldTotal => financeNum(_sale['totalAmount']);

  double get _diffTotal => _newTotal - _oldTotal;

  String get _auditStatus => financeText(_sale['priceAuditStatus'], fallback: 'pending');

  bool get _approved => _auditStatus == 'approved';

  String? _validate() {
    if (_lines.isEmpty) return '该销售单没有可审核的明细';
    for (var i = 0; i < _lines.length; i++) {
      final line = _lines[i];
      if (line.quantityInvalid) return '第 ${i + 1} 行数量必须大于 0';
      if (line.priceInvalid) return '第 ${i + 1} 行单价不能为负数';
      if (line.overStock) {
        return '第 ${i + 1} 行「${line.productName}」数量 ${formatQty(line.quantity)} 超过可用库存 ${formatQty(line.availableStock)}';
      }
    }
    return null;
  }

  Future<void> _approve() async {
    final error = _validate();
    if (error != null) {
      setState(() => _error = error);
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认审核通过'),
        content: Text(
          '单号 #${financeNumberText(_sale['number'])} 审核后金额将更新为 ${formatMoney(_newTotal)}'
          '${_diffTotal.abs() > 0.005 ? '（较原单 ${_diffTotal >= 0 ? '+' : ''}${formatMoney(_diffTotal)}）' : ''}。\n\n'
          '通过后该销售单即可打印与出库，明细数量变动会同步回补/扣减库存。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('审核通过'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted || _saving) return;
    await _submit(status: 'approved', note: _note.text.trim());
  }

  Future<void> _reject() async {
    final note = TextEditingController(text: _note.text.trim());
    final reason = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('驳回销售单'),
        content: SizedBox(
          width: 420,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                '驳回后销售单不能打印与出库，需修改价格后重新审核。请填写驳回原因。',
                style: TextStyle(fontSize: 12, color: AppColors.muted),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: note,
                minLines: 3,
                maxLines: 4,
                autofocus: true,
                decoration: const InputDecoration(hintText: '驳回原因（必填）'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.danger,
              foregroundColor: Colors.white,
            ),
            onPressed: () {
              final value = note.text.trim();
              if (value.isEmpty) return;
              Navigator.of(context).pop(value);
            },
            child: const Text('确认驳回'),
          ),
        ],
      ),
    );
    note.dispose();
    if (reason == null || reason.isEmpty || !mounted || _saving) return;
    await _submit(status: 'rejected', note: reason);
  }

  Future<void> _submit({required String status, required String note}) async {
    setState(() {
      _saving = true;
      _error = '';
    });
    try {
      final body = <String, dynamic>{'status': status, 'note': note};
      if (status == 'approved') {
        body['items'] = _lines.map((line) => line.toPayload()).toList();
      }
      final json = await widget.controller.api.patchJson(
        'sale/priceAudit/${widget.saleId}',
        body: body,
      );
      if (!mounted) return;
      Navigator.of(context).pop(
        MutationResult.success(
          financeText(json['message'], fallback: '审核完成'),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = error.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.surface,
      insetPadding: const EdgeInsets.symmetric(horizontal: 30, vertical: 22),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      clipBehavior: Clip.antiAlias,
      child: SizedBox(
        width: 1040,
        height: 760,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _header(),
            const Divider(height: 1),
            Expanded(child: _body()),
            const Divider(height: 1),
            _footer(),
          ],
        ),
      ),
    );
  }

  Widget _header() {
    final client = financeMap(_sale['client']);
    final clientName = financeText(
      client['name'],
      fallback: financeText(_sale['clientName'], fallback: '未指定客户'),
    );
    final status = _approved
        ? const FinancePill(text: '已通过 · 可打印', tone: FinanceTone.ok)
        : _auditStatus == 'rejected'
        ? const FinancePill(text: '已驳回', tone: FinanceTone.bad)
        : const FinancePill(text: '待审核', tone: FinanceTone.warn);
    return Container(
      padding: const EdgeInsets.fromLTRB(22, 16, 14, 14),
      color: AppColors.surfaceAlt,
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(9),
            ),
            child: const Icon(
              Icons.fact_check_outlined,
              size: 19,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text(
                      '审核销售单 #${financeNumberText(_sale['number'])}',
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(width: 8),
                    status,
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  '$clientName · ${financeDay(_sale['date'])} · 逐条核对商品价格与数量，通过后方可打印出库',
                  style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: _saving ? null : () => Navigator.of(context).pop(),
            icon: const Icon(Icons.close_rounded, size: 20),
          ),
        ],
      ),
    );
  }

  Widget _body() {
    if (_loading) {
      return const FinanceEmpty(title: '正在加载审核明细', loading: true);
    }
    if (_error.isNotEmpty && _sale.isEmpty) {
      return Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(16),
            child: Text(
              _error,
              style: const TextStyle(color: AppColors.danger, fontSize: 12),
            ),
          ),
          OutlinedButton.icon(
            onPressed: _load,
            icon: const Icon(Icons.refresh_rounded, size: 16),
            label: const Text('重新加载'),
          ),
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(22, 14, 22, 12),
          child: Row(
            children: [
              Expanded(
                child: FinanceFieldTile(
                  label: '客户 / 下单日',
                  value:
                      '${financeText(financeMap(_sale['client'])['name'], fallback: '未指定客户')} · ${financeDay(_sale['date'])}',
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '原单据金额 / 明细',
                  value: '${formatMoney(_oldTotal)} · ${_lines.length} 条',
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '审核后金额',
                  value:
                      '${formatMoney(_newTotal)}（${_diffTotal >= 0 ? '+' : ''}${formatMoney(_diffTotal)}）',
                  valueColor: _diffTotal.abs() > 0.005
                      ? (_diffTotal >= 0 ? AppColors.warning : AppColors.danger)
                      : AppColors.success,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FinanceFieldTile(
                  label: '审核状态',
                  value: switch (_auditStatus) {
                    'approved' => '已通过 · 可打印',
                    'rejected' => '已驳回',
                    _ => '待审核',
                  },
                  valueColor: switch (_auditStatus) {
                    'approved' => AppColors.success,
                    'rejected' => AppColors.danger,
                    _ => AppColors.warning,
                  },
                ),
              ),
            ],
          ),
        ),
        Expanded(child: _itemsTable()),
        if (_error.isNotEmpty)
          Container(
            margin: const EdgeInsets.fromLTRB(22, 0, 22, 10),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: AppColors.dangerSoft,
              borderRadius: BorderRadius.circular(7),
            ),
            child: Row(
              children: [
                const Icon(
                  Icons.error_outline_rounded,
                  size: 15,
                  color: AppColors.danger,
                ),
                const SizedBox(width: 7),
                Expanded(
                  child: Text(
                    _error,
                    style: const TextStyle(
                      fontSize: 11.5,
                      color: AppColors.danger,
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _itemsTable() {
    if (_lines.isEmpty) {
      return const FinanceEmpty(
        title: '该销售单没有审核明细',
        description: '请先在销售管理中补充商品明细',
      );
    }
    return Column(
      children: [
        Container(
          height: 36,
          color: AppColors.surfaceAlt,
          padding: const EdgeInsets.symmetric(horizontal: 22),
          child: Row(
            children: const [
              Expanded(flex: 4, child: _TH('商品 / 条码')),
              SizedBox(width: 128, child: _TH('可用库存')),
              SizedBox(width: 74, child: _TH('零售价')),
              SizedBox(width: 86, child: _TH('成本价')),
              SizedBox(width: 82, child: _TH('单据单价')),
              SizedBox(width: 74, child: _TH('数量')),
              SizedBox(width: 88, child: _TH('小计', align: TextAlign.right)),
              SizedBox(width: 120, child: _TH('与零售价差异')),
              SizedBox(width: 34),
            ],
          ),
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            padding: EdgeInsets.zero,
            itemCount: _lines.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _lineRow(index, _lines[index]),
          ),
        ),
      ],
    );
  }

  Widget _lineRow(int index, _AuditLine line) {
    final diffColor = line.diffRetail < -0.005
        ? AppColors.danger
        : line.diffRetail > 0.005
        ? AppColors.warning
        : AppColors.success;
    final diffText = line.diffRetail.abs() < 0.005
        ? '与定价一致'
        : '${line.diffRetail > 0 ? '高于' : '低于'}定价 ${line.diffPercent.abs().toStringAsFixed(1)}%';
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 7),
      color: line.overStock || line.belowCost
          ? const Color(0xFFFFFAF8)
          : Colors.transparent,
      child: Row(
        children: [
          Expanded(
            flex: 4,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  line.productName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  line.barcode.isEmpty ? '无条码' : line.barcode,
                  style: const TextStyle(
                    fontSize: 9.5,
                    color: AppColors.faint,
                    fontFamily: 'Consolas',
                  ),
                ),
              ],
            ),
          ),
          SizedBox(
            width: 128,
            child: Tooltip(
              message: line.stockLabel,
              child: Text(
                formatQty(line.availableStock),
                style: TextStyle(
                  fontSize: 11,
                  color: line.overStock ? AppColors.danger : AppColors.muted,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
          SizedBox(
            width: 74,
            child: Text(
              formatMoney(line.retailPrice),
              style: const TextStyle(fontSize: 10.5, color: AppColors.ink2),
            ),
          ),
          SizedBox(
            width: 86,
            child: Text(
              formatMoney(line.costPrice),
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          SizedBox(
            width: 82,
            child: TextField(
              controller: line.priceController,
              enabled: _canAudit && !_approved && !_saving,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              style: const TextStyle(fontSize: 11.5),
              decoration: _cellDecoration(
                suffix: IconButton(
                  tooltip: '重置为零售价',
                  visualDensity: VisualDensity.compact,
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(minWidth: 20, minHeight: 20),
                  onPressed: _canAudit && !_approved ? line.resetPrice : null,
                  icon: const Icon(Icons.restart_alt_rounded, size: 14),
                ),
                error: line.priceInvalid || line.belowCost,
              ),
            ),
          ),
          SizedBox(
            width: 74,
            child: TextField(
              controller: line.quantityController,
              enabled: _canAudit && !_approved && !_saving,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              style: const TextStyle(fontSize: 11.5),
              decoration: _cellDecoration(error: line.overStock || line.quantityInvalid),
            ),
          ),
          SizedBox(
            width: 88,
            child: Text(
              formatMoney(line.subtotal),
              textAlign: TextAlign.right,
              style: const TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: AppColors.ink,
              ),
            ),
          ),
          SizedBox(
            width: 120,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  diffText,
                  style: TextStyle(
                    fontSize: 10,
                    color: diffColor,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (line.belowCost)
                  const Text(
                    '低于成本价',
                    style: TextStyle(
                      fontSize: 9.5,
                      color: AppColors.danger,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
              ],
            ),
          ),
          SizedBox(
            width: 34,
            child: Text(
              '${index + 1}',
              textAlign: TextAlign.right,
              style: const TextStyle(fontSize: 9.5, color: AppColors.faint),
            ),
          ),
        ],
      ),
    );
  }

  InputDecoration _cellDecoration({bool error = false, Widget? suffix}) {
    return InputDecoration(
      isDense: true,
      filled: true,
      fillColor: error ? AppColors.dangerSoft : AppColors.surfaceAlt,
      contentPadding: const EdgeInsets.symmetric(horizontal: 7, vertical: 8),
      suffixIcon: suffix,
      suffixIconConstraints: const BoxConstraints(minWidth: 22, minHeight: 22),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(5),
        borderSide: BorderSide(
          color: error ? AppColors.danger : AppColors.border,
        ),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(5),
        borderSide: BorderSide(
          color: error ? AppColors.danger : AppColors.border,
        ),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(5),
        borderSide: const BorderSide(color: AppColors.brand, width: 1.2),
      ),
    );
  }

  Widget _footer() {
    if (_loading) return const SizedBox(height: 64);
    if (_sale.isEmpty) return const SizedBox(height: 64);
    if (_approved) {
      return Container(
        padding: const EdgeInsets.fromLTRB(22, 12, 22, 12),
        color: AppColors.successSoft,
        child: Row(
          children: [
            const Icon(Icons.verified_rounded, size: 18, color: AppColors.success),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                '该单已审核通过，销售单页面现在可以打印与出库。',
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.success,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            OutlinedButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('关闭'),
            ),
          ],
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(22, 10, 22, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              SizedBox(
                width: 600,
                child: TextField(
                  controller: _note,
                  enabled: !_saving,
                  minLines: 1,
                  maxLines: 2,
                  style: const TextStyle(fontSize: 12),
                  decoration: const InputDecoration(
                    hintText: '审核备注（通过可选，驳回请填写原因）',
                    contentPadding: EdgeInsets.symmetric(
                      horizontal: 11,
                      vertical: 9,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Text(
                '毛利 ${formatMoney(_newProfit)}',
                style: TextStyle(
                  fontSize: 11,
                  color: _newProfit >= 0 ? AppColors.success : AppColors.danger,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const Spacer(),
              if (!_canAudit)
                const Text(
                  '当前账号缺少审核动作权限',
                  style: TextStyle(fontSize: 11, color: AppColors.faint),
                )
              else ...[
                OutlinedButton(
                  onPressed: _saving ? null : _reject,
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AppColors.danger,
                    side: const BorderSide(color: Color(0xFFF1C9C9)),
                  ),
                  child: const Text('驳回'),
                ),
                const SizedBox(width: 8),
                FilledButton.icon(
                  onPressed: _saving ? null : _approve,
                  icon: _saving
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : const Icon(Icons.check_rounded, size: 16),
                  label: Text(_saving ? '提交中…' : '审核通过'),
                ),
              ],
            ],
          ),
          if (!_canAudit) ...[
            const SizedBox(height: 6),
            const Text(
              '财务角色默认拥有审核动作；其他账号需由管理员单独授予 approve 权限。',
              style: TextStyle(fontSize: 10, color: AppColors.faint),
            ),
          ],
        ],
      ),
    );
  }
}

class _TH extends StatelessWidget {
  const _TH(this.text, {this.align = TextAlign.left});

  final String text;
  final TextAlign align;

  @override
  Widget build(BuildContext context) {
    return Text(
      text,
      textAlign: align,
      style: const TextStyle(
        fontSize: 10.5,
        color: AppColors.muted,
        fontWeight: FontWeight.w600,
      ),
    );
  }
}
