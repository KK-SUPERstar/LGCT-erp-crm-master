import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'theme.dart';

class FinancePricingView extends StatefulWidget {
  const FinancePricingView({super.key, required this.controller});

  final AppController controller;

  @override
  State<FinancePricingView> createState() => _FinancePricingViewState();
}

class _FinancePricingViewState extends State<FinancePricingView> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Container(
          height: 46,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: AppColors.border),
          ),
          child: Row(
            children: [
              const Icon(
                Icons.sell_outlined,
                size: 18,
                color: AppColors.brand,
              ),
              const SizedBox(width: 7),
              const Text(
                '定价中心',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(width: 14),
              for (var i = 0; i < 3; i++) ...[
                FinanceChip(
                  label: const ['批量定价', '单商品调价', '调价历史'][i],
                  selected: _tab == i,
                  onTap: () => setState(() => _tab = i),
                ),
                const SizedBox(width: 6),
              ],
              const Spacer(),
              Text(
                widget.controller.canAction('approve')
                    ? '调价会写入历史记录，便于追溯毛利变化'
                    : '当前账号缺少 approve 权限，无法提交调价',
                style: TextStyle(
                  fontSize: 10.5,
                  color: widget.controller.canAction('approve')
                      ? AppColors.faint
                      : AppColors.danger,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Expanded(
          child: IndexedStack(
            index: _tab,
            children: [
              _BatchPricingPane(controller: widget.controller),
              _SingleAdjustPane(controller: widget.controller),
              _PriceHistoryPane(controller: widget.controller),
            ],
          ),
        ),
      ],
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                 批量定价                                   */
/* -------------------------------------------------------------------------- */

class _BatchPricingPane extends StatefulWidget {
  const _BatchPricingPane({required this.controller});

  final AppController controller;

  @override
  State<_BatchPricingPane> createState() => _BatchPricingPaneState();
}

class _BatchPricingPaneState extends State<_BatchPricingPane> {
  final Map<String, TextEditingController> _prices = {};
  List<Map<String, dynamic>> _rows = const [];
  int _page = 1;
  int _size = 10;
  int _count = 0;
  bool _loading = true;
  bool _saving = false;
  String _error = '';
  int _requestId = 0;

  int get _totalPages => _count <= 0 ? 1 : (_count / _size).ceil();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final controller in _prices.values) {
      controller.dispose();
    }
    super.dispose();
  }

  void _clearControllers() {
    for (final controller in _prices.values) {
      controller.dispose();
    }
    _prices.clear();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'product/list',
        query: {'page': '$_page', 'items': '$_size'},
      );
      if (!mounted || id != _requestId) return;
      final payload = FinanceListPayload.fromJson(
        json,
        page: _page,
        size: _size,
      );
      _clearControllers();
      for (final row in payload.rows) {
        final id = financeText(row['_id']);
        final price = financeNum(row['retailPrice']);
        _prices[id] = TextEditingController(
          text: price > 0 ? price.toStringAsFixed(2) : '',
        );
        _prices[id]!.addListener(_changed);
      }
      setState(() {
        _rows = payload.rows;
        _count = payload.count;
        _loading = false;
      });
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  bool _isChanged(Map<String, dynamic> row) {
    final id = financeText(row['_id']);
    final controller = _prices[id];
    if (controller == null) return false;
    final text = controller.text.trim();
    if (text.isEmpty) return true;
    final value = double.tryParse(text);
    if (value == null) return true;
    return (value - financeNum(row['retailPrice'])).abs() > 0.005;
  }

  List<_PricingDraft> get _changes => _rows
      .where(_isChanged)
      .map((row) {
        final controller = _prices[financeText(row['_id'])];
        return _PricingDraft(
          row: row,
          value: double.tryParse(controller?.text.trim() ?? '') ?? 0,
        );
      })
      .toList();

  double get _adjustMagnitude => _changes.fold(0, (sum, draft) {
    return sum +
        (draft.value - financeNum(draft.row['retailPrice'])).abs();
  });

  Future<void> _save() async {
    if (_saving) return;
    if (!widget.controller.canAction('approve')) {
      _toast(context, '当前账号缺少 approve 权限，无法保存定价', error: true);
      return;
    }
    final changes = _changes;
    if (changes.isEmpty) {
      _toast(context, '没有需要保存的改动');
      return;
    }
    final invalid = changes.where((draft) => draft.value < 0).toList();
    if (invalid.isNotEmpty) {
      _toast(context, '新零售价不能为负数', error: true);
      return;
    }
    final lowMargin = changes.where((draft) {
      final retail = draft.value;
      final cost = financeNum(draft.row['costPrice']);
      return retail > 0 && (retail - cost) / retail * 100 < 10;
    }).length;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('保存整页定价'),
        content: Text(
          '将保存 ${changes.length} 个商品的零售价。'
          '${lowMargin > 0 ? '\n\n其中 $lowMargin 个商品新毛利率低于 10%，保存后需财务复核。' : ''}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('确认保存'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _saving = true);
    try {
      final json = await widget.controller.api.postJson(
        'pricing/save',
        body: {
          'products': changes
              .map(
                (draft) => {
                  '_id': financeText(draft.row['_id']),
                  'retailPrice': draft.value,
                },
              )
              .toList(),
        },
      );
      if (!mounted) return;
      setState(() => _saving = false);
      _toast(context, financeText(json['message'], fallback: '定价已保存'));
      await _load();
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      _toast(context, error.toString(), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '商品总数',
              value: formatInt(_count),
              hint: '当前目录全部商品',
              tone: FinanceTone.brand,
              icon: Icons.inventory_2_outlined,
            ),
            FinanceMetricSpec(
              label: '待保存改动',
              value: formatInt(_changes.length),
              hint: '仅保存有改动的行',
              tone: _changes.isEmpty ? FinanceTone.neutral : FinanceTone.warn,
              icon: Icons.edit_note_rounded,
            ),
            FinanceMetricSpec(
              label: '本页调整幅度',
              value: formatMoney(_adjustMagnitude),
              hint: '新价与原价差额绝对值合计',
              tone: FinanceTone.neutral,
              icon: Icons.swap_vert_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 8),
                  child: FinanceModuleHeader(
                    title: '商品定价管理',
                    subtitle: '集中调整零售价，仅保存有改动的行；修改后一次提交',
                    count: _count,
                    actions: [
                      OutlinedButton.icon(
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 16),
                        label: const Text('刷新'),
                      ),
                      const SizedBox(width: 7),
                      FilledButton.icon(
                        onPressed: _saving || _changes.isEmpty ? null : _save,
                        icon: _saving
                            ? const SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                            : const Icon(Icons.save_outlined, size: 16),
                        label: Text(
                          _saving ? '保存中…' : '保存 ${_changes.length} 项改动',
                        ),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                Expanded(child: _table()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 ? () => setState(() => _page--) : null,
                  onNext: _page < _totalPages
                      ? () => setState(() => _page++)
                      : null,
                  onSize: (size) => setState(() {
                    _size = size;
                    _page = 1;
                  }),
                  left: Text(
                    '共 $_count 个商品',
                    style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载商品目录', loading: true);
    }
    if (_rows.isEmpty) {
      return const FinanceEmpty(
        title: '商品目录为空',
        description: '请先在商品管理中创建商品',
      );
    }
    return Column(
      children: [
        const FinanceTableHeader(
          cells: ['商品 / 条码', '分类', '成本价', '当前零售价', '新零售价', '新毛利率'],
          flex: [3, 2, 2, 2, 2, 2],
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: _rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _row(_rows[index]),
          ),
        ),
      ],
    );
  }

  Widget _row(Map<String, dynamic> row) {
    final id = financeText(row['_id']);
    final controller = _prices[id];
    final newValue = double.tryParse(controller?.text.trim() ?? '') ??
        financeNum(row['retailPrice']);
    final cost = financeNum(row['costPrice']);
    final margin = newValue <= 0 ? 0.0 : (newValue - cost) / newValue * 100;
    final changed = _isChanged(row);
    return Container(
      height: 56,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      color: changed ? const Color(0xFFFFFCF3) : Colors.transparent,
      child: Row(
        children: [
          Expanded(
            flex: 3,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  financeText(row['name']),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink,
                  ),
                ),
                const SizedBox(height: 1),
                Text(
                  financeText(row['barcode'], fallback: '无条码'),
                  style: const TextStyle(
                    fontSize: 9.5,
                    color: AppColors.faint,
                    fontFamily: 'Consolas',
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              financeText(row['category']),
              style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              formatMoney(cost),
              style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              formatMoney(financeNum(row['retailPrice'])),
              style: const TextStyle(fontSize: 11, color: AppColors.ink2),
            ),
          ),
          Expanded(
            flex: 2,
            child: SizedBox(
              height: 32,
              child: TextField(
                controller: controller,
                enabled: !_saving,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                style: const TextStyle(fontSize: 11.5),
                decoration: InputDecoration(
                  isDense: true,
                  filled: true,
                  fillColor: changed ? AppColors.warningSoft : AppColors.surfaceAlt,
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 7,
                  ),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(5),
                    borderSide: BorderSide(
                      color: changed ? AppColors.warning : AppColors.border,
                    ),
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(5),
                    borderSide: BorderSide(
                      color: changed ? AppColors.warning : AppColors.border,
                    ),
                  ),
                ),
              ),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              margin < 10 ? '${margin.toStringAsFixed(1)}% 偏低' : '${margin.toStringAsFixed(1)}%',
              style: TextStyle(
                fontSize: 10.5,
                color: margin < 10 ? AppColors.danger : AppColors.success,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _PricingDraft {
  const _PricingDraft({required this.row, required this.value});

  final Map<String, dynamic> row;
  final double value;
}

/* -------------------------------------------------------------------------- */
/*                                单商品调价                                   */
/* -------------------------------------------------------------------------- */

class _SingleAdjustPane extends StatefulWidget {
  const _SingleAdjustPane({required this.controller});

  final AppController controller;

  @override
  State<_SingleAdjustPane> createState() => _SingleAdjustPaneState();
}

class _SingleAdjustPaneState extends State<_SingleAdjustPane> {
  final TextEditingController _search = TextEditingController();
  final TextEditingController _newPrice = TextEditingController();
  final TextEditingController _reason = TextEditingController();
  List<Map<String, dynamic>> _products = const [];
  Map<String, dynamic>? _selected;
  bool _loading = true;
  bool _saving = false;
  String _error = '';

  @override
  void initState() {
    super.initState();
    _load();
    _newPrice.addListener(_changed);
  }

  @override
  void dispose() {
    _search.dispose();
    _newPrice.removeListener(_changed);
    _newPrice.dispose();
    _reason.dispose();
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson('product/listAll');
      if (!mounted) return;
      setState(() {
        _products = financeRows(json['result']);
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

  void _select(Map<String, dynamic> product) {
    setState(() {
      _selected = product;
      _newPrice.text = financeNum(product['retailPrice']).toStringAsFixed(2);
      _reason.clear();
    });
  }

  double get _oldPrice => _selected == null
      ? 0
      : financeNum(_selected!['retailPrice']);

  double get _cost => _selected == null ? 0 : financeNum(_selected!['costPrice']);

  double get _newValue => double.tryParse(_newPrice.text.trim()) ?? 0;

  double get _diff => _newValue - _oldPrice;

  double get _newMargin =>
      _newValue <= 0 ? 0 : (_newValue - _cost) / _newValue * 100;

  Future<void> _submit() async {
    if (_saving) return;
    if (!widget.controller.canAction('approve')) {
      _toast(context, '当前账号缺少 approve 权限，无法提交调价', error: true);
      return;
    }
    if (_selected == null) {
      _toast(context, '请选择商品', error: true);
      return;
    }
    if (_newValue <= 0) {
      _toast(context, '新零售价必须大于 0', error: true);
      return;
    }
    if (_reason.text.trim().isEmpty) {
      _toast(context, '请填写调价原因', error: true);
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('确认调价'),
        content: Text(
          '「${financeText(_selected!['name'])}」零售价将由 ${formatMoney(_oldPrice)} 调整为 ${formatMoney(_newValue)}。\n\n'
          '${_newMargin < 10 ? '调价后毛利率 ${_newMargin.toStringAsFixed(1)}%，低于 10%，需财务复核。' : '调价将写入历史记录。'}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('确认调价'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _saving = true);
    try {
      final json = await widget.controller.api.postJson(
        'pricing/adjust',
        body: {
          'product': financeText(_selected!['_id']),
          'oldPrice': _oldPrice,
          'newPrice': _newValue,
          'reason': _reason.text.trim(),
        },
      );
      if (!mounted) return;
      setState(() => _saving = false);
      _toast(context, financeText(json['message'], fallback: '调价成功'));
      _newPrice.text = _newValue.toStringAsFixed(2);
      await _load();
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      _toast(context, error.toString(), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return FinancePane(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 12, 18, 10),
            child: FinanceModuleHeader(
              title: '单商品调价',
              subtitle: '调整商品零售价并说明原因，提交后写入调价历史',
              count: _products.length,
              actions: [
                OutlinedButton.icon(
                  onPressed: _loading ? null : _load,
                  icon: const Icon(Icons.refresh_rounded, size: 16),
                  label: const Text('刷新商品'),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: _loading
                ? const FinanceEmpty(title: '正在加载商品目录', loading: true)
                : _error.isNotEmpty
                ? FinanceEmpty(title: '加载失败', description: _error)
                : SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          flex: 3,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const Text(
                                '选择商品',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w600,
                                  color: AppColors.muted,
                                ),
                              ),
                              const SizedBox(height: 6),
                              Autocomplete<Map<String, dynamic>>(
                                optionsBuilder: (value) {
                                  final query = value.text.trim().toLowerCase();
                                  if (query.isEmpty) {
                                    return _products.take(12);
                                  }
                                  return _products.where((product) {
                                    final name =
                                        financeText(product['name']).toLowerCase();
                                    final barcode =
                                        financeText(product['barcode']).toLowerCase();
                                    return name.contains(query) ||
                                        barcode.contains(query);
                                  }).take(12);
                                },
                                displayStringForOption: (product) =>
                                    '${financeText(product['name'])} · ${financeText(product['barcode'], fallback: '无条码')}',
                                onSelected: _select,
                                fieldViewBuilder:
                                    (context, controller, focusNode, onSubmit) {
                                      return TextField(
                                        controller: controller,
                                        focusNode: focusNode,
                                        decoration: const InputDecoration(
                                          hintText: '输入商品名或条码搜索',
                                          prefixIcon: Icon(
                                            Icons.search_rounded,
                                            size: 18,
                                          ),
                                        ),
                                      );
                                    },
                                optionsViewBuilder: (context, onSelected, options) {
                                  final list = options.toList();
                                  return Align(
                                    alignment: Alignment.topLeft,
                                    child: Material(
                                      elevation: 6,
                                      borderRadius: BorderRadius.circular(8),
                                      color: AppColors.surface,
                                      child: ConstrainedBox(
                                        constraints: const BoxConstraints(
                                          maxHeight: 300,
                                          maxWidth: 560,
                                        ),
                                        child: ListView.builder(
                                          padding: EdgeInsets.zero,
                                          shrinkWrap: true,
                                          itemCount: list.length,
                                          itemBuilder: (context, index) {
                                            final product = list[index];
                                            return ListTile(
                                              dense: true,
                                              title: Text(
                                                financeText(product['name']),
                                                style: const TextStyle(
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w600,
                                                  color: AppColors.ink,
                                                ),
                                              ),
                                              subtitle: Text(
                                                '${financeText(product['barcode'], fallback: '无条码')} · 售价 ${formatMoney(financeNum(product['retailPrice']))} · 库存 ${formatQty(financeNum(product['stock']))}',
                                                style: const TextStyle(
                                                  fontSize: 9.5,
                                                  color: AppColors.faint,
                                                ),
                                              ),
                                              onTap: () => onSelected(product),
                                            );
                                          },
                                        ),
                                      ),
                                    ),
                                  );
                                },
                              ),
                              const SizedBox(height: 12),
                              if (_selected == null)
                                const FinanceEmpty(
                                  title: '尚未选择商品',
                                  description: '搜索并选择商品后显示当前售价与调价预览',
                                  icon: Icons.sell_outlined,
                                )
                              else ...[
                                Row(
                                  children: [
                                    Expanded(
                                      child: FinanceFieldTile(
                                        label: '当前售价',
                                        value: formatMoney(_oldPrice),
                                        valueColor: AppColors.brand,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: FinanceFieldTile(
                                        label: '成本价',
                                        value: formatMoney(_cost),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: FinanceFieldTile(
                                        label: '当前库存',
                                        value:
                                            '${formatQty(financeNum(_selected!['stock']))} ${financeText(_selected!['unit'], fallback: '')}',
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                const Text(
                                  '新零售价',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w600,
                                    color: AppColors.muted,
                                  ),
                                ),
                                const SizedBox(height: 6),
                                SizedBox(
                                  width: 260,
                                  child: TextField(
                                    controller: _newPrice,
                                    enabled: !_saving,
                                    keyboardType: const TextInputType.numberWithOptions(
                                      decimal: true,
                                    ),
                                    decoration: const InputDecoration(
                                      prefixText: '¥ ',
                                      hintText: '输入新的零售价',
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 12),
                                const Text(
                                  '调价原因',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w600,
                                    color: AppColors.muted,
                                  ),
                                ),
                                const SizedBox(height: 6),
                                TextField(
                                  controller: _reason,
                                  enabled: !_saving,
                                  minLines: 3,
                                  maxLines: 4,
                                  decoration: const InputDecoration(
                                    hintText: '例如：供应商成本上涨 / 清库存促销 / 竞品调价',
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                        const SizedBox(width: 22),
                        SizedBox(
                          width: 340,
                          child: _previewCard(),
                        ),
                      ],
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _previewCard() {
    final selected = _selected;
    final warning = _newValue > 0 && _newMargin < 10;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            '调价预览',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: AppColors.ink,
            ),
          ),
          const SizedBox(height: 12),
          if (selected == null)
            const Text(
              '选择商品后显示变动金额、幅度与毛利率。',
              style: TextStyle(fontSize: 11, color: AppColors.faint),
            )
          else ...[
            Text(
              financeText(selected['name']),
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: AppColors.ink,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              financeText(selected['barcode'], fallback: '无条码'),
              style: const TextStyle(
                fontSize: 10,
                color: AppColors.faint,
                fontFamily: 'Consolas',
              ),
            ),
            const Divider(height: 22),
            _previewLine('原价', formatMoney(_oldPrice)),
            const SizedBox(height: 8),
            _previewLine(
              '新价',
              formatMoney(_newValue),
              color: _diff > 0.005
                  ? AppColors.warning
                  : _diff < -0.005
                  ? AppColors.danger
                  : AppColors.ink,
            ),
            const SizedBox(height: 8),
            _previewLine(
              '变动',
              '${_diff >= 0 ? '+' : ''}${formatMoney(_diff)}（${_oldPrice <= 0 ? '—' : '${(_diff / _oldPrice * 100).toStringAsFixed(1)}%'}）',
              color: _diff >= 0 ? AppColors.warning : AppColors.success,
            ),
            const SizedBox(height: 8),
            _previewLine(
              '新毛利率',
              '${_newMargin.toStringAsFixed(1)}%',
              color: warning ? AppColors.danger : AppColors.success,
            ),
            if (warning) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(9),
                decoration: BoxDecoration(
                  color: AppColors.dangerSoft,
                  borderRadius: BorderRadius.circular(7),
                ),
                child: const Text(
                  '新毛利率低于 10%，确认后需财务复核。',
                  style: TextStyle(
                    fontSize: 10.5,
                    color: AppColors.danger,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: _saving ? null : _submit,
              icon: _saving
                  ? const SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Icon(Icons.price_change_outlined, size: 16),
              label: Text(_saving ? '提交中…' : '确认调价'),
            ),
          ],
        ],
      ),
    );
  }

  Widget _previewLine(String label, String value, {Color? color}) {
    return Row(
      children: [
        Text(label, style: const TextStyle(fontSize: 11, color: AppColors.muted)),
        const Spacer(),
        Text(
          value,
          style: TextStyle(
            fontSize: 12,
            color: color ?? AppColors.ink,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                 调价历史                                   */
/* -------------------------------------------------------------------------- */

class _PriceHistoryPane extends StatefulWidget {
  const _PriceHistoryPane({required this.controller});

  final AppController controller;

  @override
  State<_PriceHistoryPane> createState() => _PriceHistoryPaneState();
}

class _PriceHistoryPaneState extends State<_PriceHistoryPane> {
  List<Map<String, dynamic>> _rows = const [];
  int _page = 1;
  int _size = 10;
  int _count = 0;
  bool _loading = true;
  String _error = '';
  int _requestId = 0;

  int get _totalPages => _count <= 0 ? 1 : (_count / _size).ceil();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final json = await widget.controller.api.getJson(
        'pricechange/list',
        query: {'page': '$_page', 'items': '$_size'},
      );
      if (!mounted || id != _requestId) return;
      final payload = FinanceListPayload.fromJson(
        json,
        page: _page,
        size: _size,
      );
      setState(() {
        _rows = payload.rows;
        _count = payload.count;
        _loading = false;
      });
    } catch (error) {
      if (!mounted || id != _requestId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  int get _upCount => _rows.where((row) {
    return financeNum(row['newValue']) > financeNum(row['oldValue']);
  }).length;

  int get _downCount => _rows.where((row) {
    return financeNum(row['newValue']) < financeNum(row['oldValue']);
  }).length;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '调价记录总数',
              value: formatInt(_count),
              hint: '用于追溯毛利变化',
              tone: FinanceTone.brand,
              icon: Icons.history_rounded,
            ),
            FinanceMetricSpec(
              label: '本页上调',
              value: formatInt(_upCount),
              hint: '新价高于原价',
              tone: FinanceTone.warn,
              icon: Icons.trending_up_rounded,
            ),
            FinanceMetricSpec(
              label: '本页下调',
              value: formatInt(_downCount),
              hint: '新价低于原价',
              tone: FinanceTone.ok,
              icon: Icons.trending_down_rounded,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '历史调价',
                    subtitle: '商品价格变更记录，用于追溯毛利变化',
                    count: _count,
                    actions: [
                      IconButton(
                        tooltip: '刷新',
                        onPressed: _loading ? null : _load,
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
                if (_loading)
                  const SizedBox(
                    height: 2,
                    child: LinearProgressIndicator(minHeight: 2),
                  )
                else
                  const SizedBox(height: 2),
                Expanded(child: _table()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: _totalPages,
                  size: _size,
                  onPrev: _page > 1 ? () => setState(() => _page--) : null,
                  onNext: _page < _totalPages
                      ? () => setState(() => _page++)
                      : null,
                  onSize: (size) => setState(() {
                    _size = size;
                    _page = 1;
                  }),
                  left: Text(
                    '共 $_count 条调价记录',
                    style: const TextStyle(fontSize: 10.5, color: AppColors.faint),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _table() {
    if (_error.isNotEmpty) {
      return FinanceEmpty(title: '加载失败', description: _error);
    }
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载调价记录', loading: true);
    }
    if (_rows.isEmpty) {
      return const FinanceEmpty(
        title: '暂无调价记录',
        description: '单商品调价或批量保存定价后会留下记录',
      );
    }
    return Column(
      children: [
        const FinanceTableHeader(
          cells: ['商品 / 条码', '原价', '新价', '变动', '原因', '调价时间'],
          flex: [3, 2, 2, 2, 3, 2],
        ),
        const Divider(height: 1),
        Expanded(
          child: ListView.separated(
            itemCount: _rows.length,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.borderSoft),
            itemBuilder: (context, index) => _row(_rows[index]),
          ),
        ),
      ],
    );
  }

  Widget _row(Map<String, dynamic> row) {
    final oldValue = financeNum(row['oldValue']);
    final newValue = financeNum(row['newValue']);
    final diff = newValue - oldValue;
    final product = financeMap(row['product']);
    return Container(
      height: 56,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        children: [
          Expanded(
            flex: 3,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  financeText(
                    row['productName'],
                    fallback: financeText(product['name']),
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink,
                  ),
                ),
                if (product.isNotEmpty) ...[
                  const SizedBox(height: 1),
                  Text(
                    financeText(product['barcode'], fallback: ''),
                    style: const TextStyle(
                      fontSize: 9,
                      color: AppColors.faint,
                      fontFamily: 'Consolas',
                    ),
                  ),
                ],
              ],
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              formatMoney(oldValue),
              style: const TextStyle(
                fontSize: 10.5,
                color: AppColors.faint,
                decoration: TextDecoration.lineThrough,
              ),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              formatMoney(newValue),
              style: const TextStyle(
                fontSize: 11,
                color: AppColors.ink,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              '${diff >= 0 ? '+' : ''}${formatMoney(diff)}',
              style: TextStyle(
                fontSize: 11,
                color: diff >= 0 ? AppColors.warning : AppColors.success,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          Expanded(
            flex: 3,
            child: Text(
              financeText(row['reason'], fallback: '未填写'),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 10, color: AppColors.muted),
            ),
          ),
          Expanded(
            flex: 2,
            child: Text(
              financeDateTime(row['created']),
              style: const TextStyle(
                fontSize: 10,
                color: AppColors.faint,
                fontFamily: 'Consolas',
              ),
            ),
          ),
        ],
      ),
    );
  }
}

void _toast(BuildContext context, String message, {bool error = false}) {
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(message),
      backgroundColor: error ? AppColors.danger : AppColors.ink,
      duration: const Duration(seconds: 3),
    ),
  );
}
