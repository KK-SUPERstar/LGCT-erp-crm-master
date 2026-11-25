import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../core/draft_db.dart';
import '../models/models.dart';
import '../widgets/common.dart';
import 'purchase_detail_page.dart';

/// 采购入库：列表（分页）+ 创建（供应商 + 行项目 + 离线草稿）
class PurchasePage extends StatefulWidget {
  const PurchasePage({super.key});

  @override
  State<PurchasePage> createState() => _PurchasePageState();
}

class _PurchasePageState extends State<PurchasePage> {
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;
  List<Purchase> _list = [];
  int _page = 1;
  int _pages = 1;
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
    _load();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) {
      _loadMore();
    }
  }

  /// 首屏 / 下拉刷新：从第 1 页重新加载
  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('purchase/list', query: {
        'page': 1,
        'items': 20,
        'sortBy': 'number',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final pagination = data['pagination'] is Map ? data['pagination'] as Map : const {};
      setState(() {
        _list = (result is List ? result : const [])
            .whereType<Map<String, dynamic>>()
            .map(Purchase.fromJson)
            .toList();
        _pages = pagination['pages'] is num ? (pagination['pages'] as num).toInt() : 1;
        _page = 1;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  /// 滚动到底：追加下一页（防重入）
  Future<void> _loadMore() async {
    if (_loadingMore || _loading || _page >= _pages) return;
    _loadingMore = true;
    if (mounted) setState(() {});
    try {
      final next = _page + 1;
      final data = await ApiClient.get('purchase/list', query: {
        'page': next,
        'items': 20,
        'sortBy': 'number',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final rows = (result is List ? result : const [])
          .whereType<Map<String, dynamic>>()
          .map(Purchase.fromJson)
          .toList();
      if (!mounted) return;
      setState(() {
        _list = [..._list, ...rows];
        _page = next;
      });
    } on ApiException {
      // 加载更多失败静默，继续滚动会重试
    } finally {
      _loadingMore = false;
      if (mounted) setState(() {});
    }
  }

  Future<void> _openCreate() async {
    final done = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const PurchaseCreatePage()),
    );
    if (done == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('采购入库'),
        actions: [
          IconButton(icon: const Icon(Icons.add), tooltip: '新建采购单', onPressed: _openCreate),
        ],
      ),
      body: _loading && _list.isEmpty
          ? loadingView()
          : _error != null && _list.isEmpty
              ? errorView(_error!, _load)
              : _list.isEmpty
                  ? emptyView('暂无采购单')
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.separated(
                        controller: _scroll,
                        itemCount: _list.length + 1,
                        separatorBuilder: (_, __) => const Divider(height: 1),
                        itemBuilder: (c, i) {
                          if (i == _list.length) {
                            return pagedFooter(loadingMore: _loadingMore, hasMore: _page < _pages);
                          }
                          final p = _list[i];
                          return ListTile(
                            onTap: () async {
                              await Navigator.of(context).push(
                                MaterialPageRoute(
                                  builder: (_) => PurchaseDetailPage(purchaseId: p.id, initial: p),
                                ),
                              );
                            },
                            title: Text('#${p.number}  ${p.supplierName}', style: const TextStyle(fontWeight: FontWeight.w600)),
                            subtitle: Text(
                              [if (p.items.isNotEmpty) '${p.items.length} 项', p.note.isNotEmpty ? p.note : '无备注']
                                  .join(' · '),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                            trailing: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text('¥${p.totalAmount}', style: const TextStyle(fontWeight: FontWeight.bold)),
                                Text(fmtDateTime(p.date),
                                    style: TextStyle(fontSize: 11, color: Colors.grey.shade600)),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}

/// 新建采购单
class PurchaseCreatePage extends StatefulWidget {
  const PurchaseCreatePage({super.key});

  @override
  State<PurchaseCreatePage> createState() => _PurchaseCreatePageState();
}

class _PurchaseCreatePageState extends State<PurchaseCreatePage> {
  static const _draftType = 'purchase';

  // 产品全量缓存（扫码/条码匹配用）：与销售端一致，30 分钟内复用，
  // 避免每扫一次就拉 1000 条商品
  static List<Product>? _productCache;
  static DateTime? _cacheTime;
  static const _cacheMinutes = 30;

  String? _supplierId;
  String _supplierName = '';
  final _noteCtrl = TextEditingController();
  final List<PurchaseLine> _lines = [];
  bool _submitting = false;
  int _lineVersion = 0;

  @override
  void initState() {
    super.initState();
    _restoreDraft();
  }

  @override
  void dispose() {
    _noteCtrl.dispose();
    super.dispose();
  }

  Future<void> _restoreDraft() async {
    final draft = await DraftDb.getDraft(_draftType);
    if (draft == null || !mounted) return;
    _supplierId = draft['supplierId']?.toString();
    _supplierName = draft['supplierName']?.toString() ?? '';
    _noteCtrl.text = draft['note']?.toString() ?? '';
    final raw = draft['lines'];
    if (raw is List) {
      _lines.clear();
      for (final it in raw) {
        if (it is Map) {
          _lines.add(PurchaseLine(
            productId: it['productId']?.toString() ?? '',
            barcode: it['barcode']?.toString() ?? '',
            name: it['name']?.toString() ?? '',
            quantity: num.tryParse(it['quantity']?.toString() ?? '') ?? 1,
            costPrice: num.tryParse(it['costPrice']?.toString() ?? '') ?? 0,
          ));
        }
      }
    }
    if (mounted) {
      setState(() {});
      toast(context, '已恢复上次未提交的采购草稿');
    }
  }

  Future<void> _saveDraft() async {
    await DraftDb.saveDraft(_draftType, {
      'supplierId': _supplierId,
      'supplierName': _supplierName,
      'note': _noteCtrl.text,
      'lines': _lines
          .map((e) => {'productId': e.productId, 'barcode': e.barcode, 'name': e.name, 'quantity': e.quantity, 'costPrice': e.costPrice})
          .toList(),
    });
  }

  Future<void> _onBack() async {
    await _saveDraft();
    if (mounted) Navigator.pop(context, false);
  }

  Future<void> _pickSupplier() async {
    final s = await Navigator.of(context).push<Supplier>(
      MaterialPageRoute(builder: (_) => const _SupplierPicker()),
    );
    if (s != null) {
      setState(() {
        _supplierId = s.id;
        _supplierName = s.name;
      });
    }
  }

  /// 产品缓存（30 分钟有效期；扫码/连续录入时只拉一次全量）
  Future<List<Product>> _products({bool force = false}) async {
    final now = DateTime.now();
    final fresh = _productCache != null &&
        _cacheTime != null &&
        now.difference(_cacheTime!).inMinutes < _cacheMinutes;
    if (!force && fresh) return _productCache!;
    final data = await ApiClient.get('product/listAll');
    final result = data['result'];
    final list = (result is List ? result : const [])
        .whereType<Map<String, dynamic>>()
        .map(Product.fromJson)
        .toList();
    _productCache = list;
    _cacheTime = now;
    return list;
  }

  Future<void> _addByBarcode(String raw) async {
    final barcode = raw.trim();
    if (barcode.isEmpty) return;
    try {
      // 1) 精确匹配（30 分钟全量缓存）
      final products = await _products();
      final exact = products.where((p) => p.barcode == barcode).toList();
      if (exact.isNotEmpty) {
        _addPurchaseLine(exact.first);
        return;
      }
      // 2) 模糊匹配：条码包含输入（支持输 4/6 位），多个候选弹窗选择
      final fd = await ApiClient.get('product/list', query: {'items': 50, 'fields': 'barcode', 'q': barcode});
      final fuzzy = (fd['result'] is List ? fd['result'] as List : const [])
          .whereType<Map<String, dynamic>>()
          .map(Product.fromJson)
          .where((p) => p.barcode.contains(barcode))
          .toList();
      if (fuzzy.isEmpty) {
        if (!mounted) return;
        toast(context, '未找到条码 $barcode 的商品', isError: true);
        return;
      }
      if (fuzzy.length == 1) {
        _addPurchaseLine(fuzzy.first);
        return;
      }
      final picked = await pickProductDialog(context, fuzzy);
      if (picked != null) _addPurchaseLine(picked);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    }
  }

  void _addPurchaseLine(Product p) {
    setState(() {
      _lineVersion++;
      final exist = _lines.where((e) => e.productId == p.id || (e.barcode.isNotEmpty && e.barcode == p.barcode)).toList();
      if (exist.isNotEmpty) {
        exist.first.quantity = exist.first.quantity + 1;
      } else {
        _lines.add(PurchaseLine(productId: p.id, barcode: p.barcode, name: p.name, quantity: 1, costPrice: p.costPrice));
      }
    });
    toast(context, '已添加「${p.name}」');
  }

  Future<void> _manualBarcode() async {
    final ctrl = TextEditingController();
    final v = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('输入条码'),
        content: TextField(controller: ctrl, autofocus: true, decoration: const InputDecoration(hintText: '商品条码')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(c, ctrl.text.trim()), child: const Text('确定')),
        ],
      ),
    );
    ctrl.dispose();
    if (v != null && v.isNotEmpty) await _addByBarcode(v);
  }

  Future<void> _submit() async {
    if (_supplierId == null) {
      toast(context, '请先选择供货商', isError: true);
      return;
    }
    if (_lines.isEmpty) {
      toast(context, '采购明细不能为空', isError: true);
      return;
    }
    for (var i = 0; i < _lines.length; i++) {
      final l = _lines[i];
      if (l.quantity <= 0 || l.quantity != l.quantity.roundToDouble()) {
        toast(context, '第 ${i + 1} 行数量必须为正整数', isError: true);
        return;
      }
      if (l.costPrice < 0) {
        toast(context, '第 ${i + 1} 行进价不能为负数', isError: true);
        return;
      }
    }
    setState(() => _submitting = true);
    try {
      await ApiClient.post('purchase/create', {
        'supplier': _supplierId,
        'lines': null,
        'items': _lines.map((e) => {'product': e.productId, 'barcode': e.barcode, 'quantity': e.quantity, 'costPrice': e.costPrice}).toList(),
        'note': _noteCtrl.text.trim(),
      });
      await DraftDb.clearDraft(_draftType);
      // 入库后成本/库存已变，缓存作废
      _productCache = null;
      _cacheTime = null;
      if (!mounted) return;
      toast(context, '采购入库单提交成功');
      Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  num get _total => _lines.fold(0, (s, e) => s + e.quantity * e.costPrice);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('新建采购单'),
        leading: IconButton(icon: const Icon(Icons.arrow_back), onPressed: _onBack),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: ListTile(
              leading: const Icon(Icons.factory_outlined),
              title: Text(_supplierName.isEmpty ? '选择供货商 *' : _supplierName),
              trailing: const Icon(Icons.chevron_right),
              onTap: _pickSupplier,
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              const Text('采购明细', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
              const Spacer(),
              IconButton(tooltip: '输入条码', onPressed: _manualBarcode, icon: const Icon(Icons.keyboard, color: Color(0xFF1668DC))),
            ],
          ),
          if (_lines.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: emptyView('点击右上角输入条码添加商品', icon: Icons.keyboard),
            )
          else
            ..._lines.asMap().entries.map((entry) {
              final i = entry.key;
              final l = entry.value;
              return _PurchaseLineCard(
                key: ValueKey('p${_lineVersion}_${l.productId}'),
                line: l,
                index: i,
                onDelete: () => setState(() {
                  _lineVersion++;
                  _lines.removeAt(i);
                }),
              );
            }),
          const SizedBox(height: 8),
          TextField(
            controller: _noteCtrl,
            maxLines: 2,
            decoration: const InputDecoration(labelText: '备注（可选）', border: OutlineInputBorder()),
          ),
          const SizedBox(height: 16),
          Card(
            color: const Color(0xFF1668DC).withValues(alpha: .08),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('合计金额', style: TextStyle(fontWeight: FontWeight.bold)),
                  Text('¥${_total.toStringAsFixed(2)}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Color(0xFF1668DC))),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _submitting ? null : _submit,
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
            child: _submitting
                ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white))
                : const Text('提交入库', style: TextStyle(fontSize: 16)),
          ),
        ],
      ),
    );
  }
}

/// 采购明细行：数量/进价可编辑（自带输入框状态）
class _PurchaseLineCard extends StatefulWidget {
  final PurchaseLine line;
  final int index;
  final VoidCallback onDelete;
  const _PurchaseLineCard({super.key, required this.line, required this.index, required this.onDelete});

  @override
  State<_PurchaseLineCard> createState() => _PurchaseLineCardState();
}

class _PurchaseLineCardState extends State<_PurchaseLineCard> {
  late final TextEditingController _qty = TextEditingController(text: '${widget.line.quantity}');
  late final TextEditingController _cost = TextEditingController(text: '${widget.line.costPrice}');

  @override
  void dispose() {
    _qty.dispose();
    _cost.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.line;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.all(10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text('${widget.index + 1}. ${l.name}', style: const TextStyle(fontWeight: FontWeight.w600))),
                IconButton(
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.delete_outline, color: Colors.redAccent, size: 20),
                  onPressed: widget.onDelete,
                ),
              ],
            ),
            Text('条码 ${l.barcode}', style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _qty,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: '数量', isDense: true, border: OutlineInputBorder()),
                    onChanged: (v) => l.quantity = num.tryParse(v.trim()) ?? 0,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    controller: _cost,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: '进价', isDense: true, border: OutlineInputBorder()),
                    onChanged: (v) => l.costPrice = num.tryParse(v.trim()) ?? 0,
                  ),
                ),
                const SizedBox(width: 8),
                SizedBox(
                  width: 90,
                  child: Text('小计\n¥${(l.quantity * l.costPrice).toStringAsFixed(2)}',
                      textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class PurchaseLine {
  String productId;
  String barcode;
  String name;
  num quantity;
  num costPrice;
  PurchaseLine({required this.productId, required this.barcode, required this.name, required this.quantity, required this.costPrice});
}

class _SupplierPicker extends StatefulWidget {
  const _SupplierPicker();

  @override
  State<_SupplierPicker> createState() => _SupplierPickerState();
}

class _SupplierPickerState extends State<_SupplierPicker> {
  bool _loading = true;
  String? _error;
  List<Supplier> _list = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('supplier/list', query: {'items': 500, 'sortBy': 'name', 'sortValue': 'asc'});
      setState(() {
        _list = (data['result'] is List ? data['result'] as List : const [])
            .whereType<Map<String, dynamic>>()
            .map(Supplier.fromJson)
            .toList();
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('选择供货商')),
      body: _loading
          ? loadingView()
          : _error != null
              ? errorView(_error!, _load)
              : _list.isEmpty
                  ? emptyView('暂无供货商，请先在网页端添加')
                  : ListView.separated(
                      itemCount: _list.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (c, i) {
                        final s = _list[i];
                        return ListTile(
                          title: Text(s.name),
                          subtitle: Text([if (s.company.isNotEmpty) s.company, if (s.phone.isNotEmpty) s.phone].join(' · ')),
                          onTap: () => Navigator.pop(context, s),
                        );
                      },
                    ),
    );
  }
}
