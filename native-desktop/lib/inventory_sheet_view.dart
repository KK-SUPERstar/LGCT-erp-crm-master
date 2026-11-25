import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

/// 条码批量盘点：扫码入行、可覆盖名称/价格，提交一次性写入 inventory/bulkCreate。
class InventorySheetView extends StatefulWidget {
  const InventorySheetView({super.key, required this.controller});

  final AppController controller;

  @override
  State<InventorySheetView> createState() => _InventorySheetViewState();
}

class _SheetLine {
  _SheetLine({
    required this.key,
    String barcode = '',
    String name = '',
    String quantity = '1',
    String costPrice = '',
    String retailPrice = '',
  }) : barcode = TextEditingController(text: barcode),
       name = TextEditingController(text: name),
       quantity = TextEditingController(text: quantity),
       costPrice = TextEditingController(text: costPrice),
       retailPrice = TextEditingController(text: retailPrice);

  final int key;
  final TextEditingController barcode;
  final TextEditingController name;
  final TextEditingController quantity;
  final TextEditingController costPrice;
  final TextEditingController retailPrice;

  double get qty => double.tryParse(quantity.text.trim()) ?? 0;
  double get cost => double.tryParse(costPrice.text.trim()) ?? 0;
  double get retail => double.tryParse(retailPrice.text.trim()) ?? 0;
  String get code => barcode.text.trim();

  void dispose() {
    barcode.dispose();
    name.dispose();
    quantity.dispose();
    costPrice.dispose();
    retailPrice.dispose();
  }
}

class _InventorySheetViewState extends State<InventorySheetView> {
  static int _seq = 0;

  final TextEditingController _scan = TextEditingController();
  final FocusNode _scanFocus = FocusNode();
  final ScrollController _scroll = ScrollController();
  final List<_SheetLine> _lines = [];
  final List<String> _errors = [];

  Timer? _draftTimer;
  String _type = 'in';
  bool _draftRestored = false;
  bool _draftReady = false;
  bool _saving = false;

  File get _draftFile {
    final appData = Platform.environment['APPDATA'];
    final home = Platform.environment['USERPROFILE'];
    final root = appData?.isNotEmpty == true
        ? appData!
        : (home?.isNotEmpty == true
              ? '$home\\AppData\\Roaming'
              : Directory.current.path);
    final dir = Directory('$root\\IDURAR ERP Native');
    if (!dir.existsSync()) dir.createSync(recursive: true);
    return File('${dir.path}\\inventory-sheet-draft.json');
  }

  @override
  void initState() {
    super.initState();
    _addBlankRow();
    _restoreDraft();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _scanFocus.requestFocus();
    });
  }

  @override
  void dispose() {
    _draftTimer?.cancel();
    _scan.dispose();
    _scanFocus.dispose();
    _scroll.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  Future<void> _restoreDraft() async {
    try {
      final file = _draftFile;
      if (!file.existsSync()) {
        _draftReady = true;
        return;
      }
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is! Map) return;
      final json = decoded.cast<String, dynamic>();
      final rawRows = json['rows'];
      if (rawRows is! List || rawRows.isEmpty) return;
      final restored = <_SheetLine>[];
      for (final raw in rawRows) {
        if (raw is! Map) continue;
        final row = raw.cast<String, dynamic>();
        restored.add(
          _SheetLine(
            key: _seq++,
            barcode: (row['barcode'] ?? '').toString(),
            name: (row['name'] ?? '').toString(),
            quantity: (row['quantity'] ?? 1).toString(),
            costPrice: (row['costPrice'] ?? '').toString(),
            retailPrice: (row['retailPrice'] ?? '').toString(),
          ),
        );
      }
      if (restored.isEmpty || !mounted) return;
      setState(() {
        for (final line in _lines) {
          line.dispose();
        }
        _lines
          ..clear()
          ..addAll(restored);
        _type = json['type'] == 'out' ? 'out' : 'in';
        _draftRestored = true;
      });
      _draftReady = true;
    } catch (_) {
      _draftReady = true;
    }
  }

  void _draftSoon() {
    if (!_draftReady) return;
    _draftTimer?.cancel();
    _draftTimer = Timer(const Duration(milliseconds: 300), _saveDraft);
  }

  Future<void> _saveDraft() async {
    try {
      await _draftFile.writeAsString(
        jsonEncode({
          'type': _type,
          'rows': [
            for (final line in _lines)
              {
                'barcode': line.barcode.text,
                'quantity': line.quantity.text,
                'name': line.name.text,
                'costPrice': line.costPrice.text,
                'retailPrice': line.retailPrice.text,
              },
          ],
        }),
      );
    } catch (_) {
      // 草稿写入失败不影响盘点主流程。
    }
  }

  void _clearDraft() {
    _draftTimer?.cancel();
    try {
      if (_draftFile.existsSync()) _draftFile.deleteSync();
    } catch (_) {}
  }

  void _addBlankRow() {
    _lines.add(_SheetLine(key: _seq++));
  }

  void _onAddRow() {
    setState(() => _addBlankRow());
    _draftSoon();
  }

  void _removeLine(_SheetLine line) {
    if (_lines.length <= 1) return;
    setState(() => _lines.remove(line));
    line.dispose();
    _draftSoon();
  }

  void _resetSheet() {
    setState(() {
      for (final line in _lines) {
        line.dispose();
      }
      _lines.clear();
      _addBlankRow();
      _type = 'in';
      _errors.clear();
      _draftRestored = false;
    });
    _clearDraft();
    _scanFocus.requestFocus();
  }

  Product? _productFor(String code) {
    for (final product in widget.controller.products) {
      if (product.barcode == code) return product;
    }
    return null;
  }

  void _addByBarcode() {
    final code = _scan.text.trim();
    if (code.isEmpty) return;
    final existing = _lines.where((line) => line.code == code).toList();
    if (existing.isNotEmpty) {
      final line = existing.first;
      final current = line.qty;
      line.quantity.text = formatQty(current + 1);
      setState(() {
        _errors.clear();
        _draftRestored = false;
      });
      _draftSoon();
      _scan.clear();
      _scanFocus.requestFocus();
      return;
    }

    final product = _productFor(code);
    final blank = _lines.where((line) => line.code.isEmpty).toList();
    _SheetLine line;
    if (blank.isNotEmpty) {
      line = blank.first;
    } else {
      line = _SheetLine(key: _seq++);
      _lines.add(line);
    }
    line.barcode.text = code;
    if (product != null) {
      line.name.text = product.name;
      line.costPrice.text = product.costPrice == 0
          ? ''
          : product.costPrice.toStringAsFixed(2);
      line.retailPrice.text = product.retailPrice == 0
          ? ''
          : product.retailPrice.toStringAsFixed(2);
    }
    setState(() {
      _errors.clear();
      _draftRestored = false;
    });
    _draftSoon();
    if (product == null) {
      _toast('条码 $code 未匹配商品，请补齐名称与价格', error: true);
    }
    _scan.clear();
    _scanFocus.requestFocus();
    if (_scroll.hasClients) {
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
      );
    }
  }

  void _setType(String type) {
    if (_type == type) return;
    setState(() {
      _type = type;
      _errors.clear();
    });
    _draftSoon();
  }

  List<_SheetLine> get _filled =>
      _lines.where((line) => line.code.isNotEmpty && line.qty > 0).toList();

  double get _totalQty =>
      _filled.fold(0, (sum, line) => sum + line.qty);

  double get _totalCost =>
      _filled.fold(0, (sum, line) => sum + line.qty * line.cost);

  bool _validate() {
    final errors = <String>[];
    final items = _lines
        .where(
          (line) =>
              line.code.isNotEmpty ||
              line.qty > 1 ||
              line.name.text.trim().isNotEmpty,
        )
        .toList();
    if (items.isEmpty) errors.add('请至少扫描或填写一条条码');
    for (var i = 0; i < items.length; i++) {
      final line = items[i];
      if (line.code.isEmpty) errors.add('第 ${i + 1} 行条码为空');
      if (line.qty <= 0) errors.add('第 ${i + 1} 行数量必须大于 0');
    }
    final codes = items.map((line) => line.code).where((code) => code.isNotEmpty);
    final seen = <String>{};
    for (final code in codes) {
      if (!seen.add(code)) {
        errors.add('条码 $code 重复出现，请合并为一行或再次扫码累加');
      }
    }
    setState(() {
      _errors
        ..clear()
        ..addAll(errors);
    });
    return errors.isEmpty;
  }

  Future<void> _submit() async {
    if (_saving || !_validate()) {
      if (_errors.isNotEmpty) _toast('请先处理汇总区的校验问题', error: true);
      return;
    }
    final items = [
      for (final line in _filled)
        {
          'barcode': line.code,
          'quantity': line.qty,
          if (line.name.text.trim().isNotEmpty) 'name': line.name.text.trim(),
          if (line.cost > 0) 'costPrice': line.cost,
          if (line.retail > 0) 'retailPrice': line.retail,
        },
    ];
    setState(() => _saving = true);
    try {
      final result = await widget.controller.api.postJson(
        'inventory/bulkCreate',
        body: {'type': _type, 'items': items},
      );
      final data = financeMap(result['result']);
      final ok = (data['successCount'] as num?)?.toInt() ?? 0;
      final fail = (data['failCount'] as num?)?.toInt() ?? 0;
      final failures = data['failures'] is List
          ? (data['failures'] as List).cast<dynamic>()
          : const [];
      await widget.controller.refresh(silent: true);
      _clearDraft();
      if (!mounted) return;
      setState(() {
        _saving = false;
        _draftRestored = false;
        for (final line in _lines) {
          line.dispose();
        }
        _lines.clear();
        _addBlankRow();
        _errors.clear();
      });
      if (fail > 0) {
        final first = failures.isEmpty
            ? ''
            : '；${financeText(financeMap(failures.first)['reason'])}';
        _toast('导入完成：成功 $ok 条，失败 $fail 条$first', error: true);
      } else {
        _toast('批量${_type == 'in' ? '入库' : '出库'}成功 $ok 条');
      }
      _scanFocus.requestFocus();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _errors
          ..clear()
          ..add(e.message);
      });
      _toast(e.message, error: true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _saving = false);
      _toast('导入失败：$e', error: true);
    }
  }

  void _toast(String message, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 460,
        backgroundColor: error ? AppColors.danger : AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.enter, control: true): _submit,
      },
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          FinanceModuleHeader(
            title: '库存盘点 / 批量导入',
            subtitle: '按条码批量入出库，扫码枪扫入后回车自动累加；Ctrl+Enter 提交',
            actions: [
              OutlinedButton.icon(
                onPressed: _resetSheet,
                icon: const Icon(Icons.restart_alt_rounded, size: 16),
                label: const Text('重新盘点'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (_draftRestored) ...[
            _DraftBanner(onClear: _resetSheet),
            const SizedBox(height: 8),
          ],
          _buildScanBar(),
          const SizedBox(height: 10),
          FinanceMetricStrip(
            metrics: [
              FinanceMetricSpec(
                label: '已填明细',
                value: '${_filled.length}',
                hint: '行',
                tone: FinanceTone.brand,
                icon: Icons.list_alt_outlined,
              ),
              FinanceMetricSpec(
                label: '合计数量',
                value: formatQty(_totalQty),
                hint: _type == 'in' ? '入库增加库存' : '出库减少库存',
                tone: FinanceTone.ok,
                icon: Icons.numbers_rounded,
              ),
              FinanceMetricSpec(
                label: '合计成本',
                value: formatMoney(_totalCost),
                hint: '按成本价折算',
                tone: FinanceTone.warn,
                icon: Icons.payments_outlined,
              ),
            ],
          ),
          const SizedBox(height: 10),
          Expanded(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: _buildLinesPane()),
                const SizedBox(width: 10),
                SizedBox(width: 270, child: _buildSummaryPane()),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildScanBar() {
    final accent = _type == 'in' ? AppColors.success : AppColors.danger;
    final soft = _type == 'in' ? AppColors.successSoft : AppColors.dangerSoft;
    return Container(
      height: 54,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.brand.withValues(alpha: 0.35)),
      ),
      child: Row(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: AppColors.brandSoft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: const Icon(
              Icons.qr_code_scanner_rounded,
              size: 18,
              color: AppColors.brand,
            ),
          ),
          const SizedBox(width: 9),
          Expanded(
            child: TextField(
              controller: _scan,
              focusNode: _scanFocus,
              onSubmitted: (_) => _addByBarcode(),
              style: const TextStyle(fontSize: 12.5),
              decoration: const InputDecoration(
                hintText: '扫码枪待命：扫描条码后回车，自动加入一行并回到此框',
                border: InputBorder.none,
                isDense: true,
              ),
            ),
          ),
          const SizedBox(width: 8),
          FilledButton.tonal(
            onPressed: _addByBarcode,
            style: FilledButton.styleFrom(
              minimumSize: const Size(0, 32),
              padding: const EdgeInsets.symmetric(horizontal: 12),
            ),
            child: const Text('加入'),
          ),
          const SizedBox(width: 10),
          Container(
            height: 26,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: soft,
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(
              _type == 'in' ? '入库模式' : '出库模式',
              style: TextStyle(
                fontSize: 10,
                color: accent,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildLinesPane() {
    return FinancePane(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            height: 45,
            padding: const EdgeInsets.fromLTRB(14, 0, 8, 0),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AppColors.border)),
            ),
            child: Row(
              children: [
                const Text('条码明细', style: AppText.sectionTitle),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    '条码与数量必填，名称与价格为可选覆盖',
                    style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                  ),
                ),
                OutlinedButton.icon(
                  onPressed: _onAddRow,
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(0, 30),
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                  ),
                  icon: const Icon(Icons.add_rounded, size: 15),
                  label: const Text('添加行'),
                ),
              ],
            ),
          ),
          const _SheetHeader(),
          const Divider(height: 1),
          Expanded(
            child: Scrollbar(
              controller: _scroll,
              thumbVisibility: true,
              child: ListView.builder(
                controller: _scroll,
                itemExtent: 45,
                itemCount: _lines.length,
                itemBuilder: (context, index) {
                  final line = _lines[index];
                  return _SheetRow(
                    line: line,
                    index: index,
                    onChanged: () {
                      setState(() {
                        _errors.clear();
                        _draftRestored = false;
                      });
                      _draftSoon();
                    },
                    onRemove: () => _removeLine(line),
                  );
                },
              ),
            ),
          ),
          Container(
            height: 34,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            alignment: Alignment.centerLeft,
            child: const Text(
              '条码不存在时按名称与价格新建商品；出库按可用库存校验',
              style: TextStyle(fontSize: 9.5, color: AppColors.faint),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSummaryPane() {
    return FinancePane(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 13, 14, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('导入汇总', style: AppText.sectionTitle),
            const SizedBox(height: 10),
            const Text(
              '类型',
              style: TextStyle(fontSize: 10, color: AppColors.muted),
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                Expanded(
                  child: _TypeButton(
                    label: '入库',
                    hint: '增加库存',
                    active: _type == 'in',
                    color: AppColors.success,
                    soft: AppColors.successSoft,
                    onTap: () => _setType('in'),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: _TypeButton(
                    label: '出库',
                    hint: '减少库存',
                    active: _type == 'out',
                    color: AppColors.danger,
                    soft: AppColors.dangerSoft,
                    onTap: () => _setType('out'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            _summaryRow('方向', _type == 'in' ? '入库' : '出库'),
            _summaryRow('有效行数', '${_filled.length}'),
            _summaryRow('合计数量', formatQty(_totalQty)),
            _summaryRow('成本金额', formatMoney(_totalCost)),
            const SizedBox(height: 10),
            if (_errors.isNotEmpty) ...[
              Container(
                padding: const EdgeInsets.fromLTRB(9, 8, 9, 8),
                decoration: BoxDecoration(
                  color: AppColors.dangerSoft,
                  borderRadius: BorderRadius.circular(7),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(
                          Icons.warning_amber_rounded,
                          size: 14,
                          color: AppColors.danger,
                        ),
                        const SizedBox(width: 4),
                        Text(
                          '请先处理 ${_errors.length} 项',
                          style: const TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w600,
                            color: AppColors.danger,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    for (final error in _errors.take(4))
                      Text(
                        '· $error',
                        style: const TextStyle(
                          fontSize: 9.5,
                          color: AppColors.danger,
                          height: 1.4,
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
            ],
            const Spacer(),
            FilledButton(
              onPressed: _saving ? null : _submit,
              style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
              child: Text(_saving ? '导入中…' : '确认导入'),
            ),
            const SizedBox(height: 7),
            const Text(
              'Ctrl + Enter 提交 · 草稿自动保存',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 9.5, color: AppColors.faint),
            ),
          ],
        ),
      ),
    );
  }

  Widget _summaryRow(String label, String value) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 6),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
          const Spacer(),
          Text(
            value,
            style: const TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
              color: AppColors.ink,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _DraftBanner extends StatelessWidget {
  const _DraftBanner({required this.onClear});

  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 7, 8, 7),
      decoration: BoxDecoration(
        color: const Color(0xFFEAF2FF),
        borderRadius: BorderRadius.circular(7),
        border: Border.all(color: const Color(0xFFC7DBFF)),
      ),
      child: Row(
        children: [
          const Icon(Icons.info_outline_rounded, size: 14, color: AppColors.brand),
          const SizedBox(width: 6),
          const Expanded(
            child: Text(
              '已恢复上次未提交的盘点草稿，修改会继续自动保存。',
              style: TextStyle(fontSize: 10.5, color: AppColors.brand),
            ),
          ),
          TextButton(
            onPressed: onClear,
            child: const Text('放弃草稿，重新盘点'),
          ),
        ],
      ),
    );
  }
}

class _SheetHeader extends StatelessWidget {
  const _SheetHeader();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 34,
      color: AppColors.surfaceAlt,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: const Row(
        children: [
          Expanded(flex: 26, child: Text('条码 *', style: _headStyle)),
          Expanded(flex: 10, child: Text('数量 *', style: _headStyle)),
          Expanded(flex: 27, child: Text('名称', style: _headStyle)),
          Expanded(flex: 15, child: Text('成本价', style: _headStyle)),
          Expanded(flex: 15, child: Text('零售价', style: _headStyle)),
          SizedBox(width: 32),
        ],
      ),
    );
  }
}

const _headStyle = TextStyle(
  fontSize: 10,
  color: AppColors.muted,
  fontWeight: FontWeight.w600,
);

class _SheetRow extends StatelessWidget {
  const _SheetRow({
    required this.line,
    required this.index,
    required this.onChanged,
    required this.onRemove,
  });

  final _SheetLine line;
  final int index;
  final VoidCallback onChanged;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
      ),
      child: Row(
        children: [
          Expanded(
            flex: 26,
            child: _cell(line.barcode, '扫描或输入条码', numeric: true),
          ),
          Expanded(flex: 10, child: _cell(line.quantity, '1', numeric: true)),
          Expanded(flex: 27, child: _cell(line.name, '可选')),
          Expanded(flex: 15, child: _cell(line.costPrice, '0.00', numeric: true)),
          Expanded(flex: 15, child: _cell(line.retailPrice, '0.00', numeric: true)),
          SizedBox(
            width: 32,
            child: IconButton(
              onPressed: onRemove,
              tooltip: '删除本行',
              icon: const Icon(
                Icons.delete_outline_rounded,
                size: 15,
                color: AppColors.muted,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _cell(
    TextEditingController controller,
    String hint, {
    bool numeric = false,
  }) {
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: TextField(
        controller: controller,
        onChanged: (_) => onChanged(),
        textAlign: numeric ? TextAlign.right : TextAlign.left,
        style: TextStyle(
          fontSize: 11.5,
          fontFeatures: numeric ? const [FontFeature.tabularFigures()] : null,
        ),
        decoration: InputDecoration(
          hintText: hint,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 7, vertical: 7),
          border: const OutlineInputBorder(),
        ),
      ),
    );
  }
}

class _TypeButton extends StatelessWidget {
  const _TypeButton({
    required this.label,
    required this.hint,
    required this.active,
    required this.color,
    required this.soft,
    required this.onTap,
  });

  final String label;
  final String hint;
  final bool active;
  final Color color;
  final Color soft;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(7),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 6),
        decoration: BoxDecoration(
          color: active ? soft : AppColors.surfaceAlt,
          borderRadius: BorderRadius.circular(7),
          border: Border.all(
            color: active ? color.withValues(alpha: 0.45) : AppColors.border,
          ),
        ),
        child: Column(
          children: [
            Text(
              label,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: active ? color : AppColors.ink2,
              ),
            ),
            const SizedBox(height: 1),
            Text(
              hint,
              style: TextStyle(
                fontSize: 9,
                color: active ? color : AppColors.faint,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
