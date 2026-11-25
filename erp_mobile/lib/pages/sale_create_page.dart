import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../core/draft_db.dart';
import '../models/models.dart';
import '../widgets/common.dart';

/// 开销售单：
/// - 客户必选（分页选择）
/// - 行项目扫码录入（mobile_scanner，工业 PDA 兼容）+ 手工输条码/搜索
/// - 离线草稿：填一半退出自动保存 SQLite；提交成功清除
/// - 前端校验：客户必选、明细非空、数量正整数、单价非负
class SaleCreatePage extends StatefulWidget {
  const SaleCreatePage({super.key});

  @override
  State<SaleCreatePage> createState() => _SaleCreatePageState();
}

class _SaleCreatePageState extends State<SaleCreatePage> {
  static const _draftType = 'sale';

  // 产品全量缓存（扫码/条码匹配用）
  static List<Product>? _productCache;
  static DateTime? _cacheTime;

  String? _clientId;
  String _clientName = '';
  final _noteCtrl = TextEditingController();
  final List<SaleItem> _items = [];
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
    _clientId = draft['clientId']?.toString();
    _clientName = draft['clientName']?.toString() ?? '';
    _noteCtrl.text = draft['note']?.toString() ?? '';
    final rawItems = draft['items'];
    if (rawItems is List) {
      _items.clear();
      for (final it in rawItems) {
        if (it is Map) {
          _items.add(SaleItem(
            productId: it['productId']?.toString() ?? '',
            barcode: it['barcode']?.toString() ?? '',
            name: it['name']?.toString() ?? '',
            quantity: num.tryParse(it['quantity']?.toString() ?? '') ?? 1,
            price: num.tryParse(it['price']?.toString() ?? '') ?? 0,
            stock: num.tryParse(it['stock']?.toString() ?? '') ?? 0,
          ));
        }
      }
    }
    if (mounted) {
      setState(() {});
      toast(context, '已恢复上次未提交的草稿');
    }
  }

  Future<void> _saveDraft() async {
    await DraftDb.saveDraft(_draftType, {
      'clientId': _clientId,
      'clientName': _clientName,
      'note': _noteCtrl.text,
      'items': _items
          .map((e) => {'productId': e.productId, 'barcode': e.barcode, 'name': e.name, 'quantity': e.quantity, 'price': e.price, 'stock': e.stock})
          .toList(),
    });
  }

  /// 返回时自动保存草稿
  Future<void> _onBack() async {
    await _saveDraft();
    if (mounted) Navigator.pop(context, false);
  }

  /// 产品缓存加载（30 分钟有效期）
  Future<List<Product>> _products() async {
    final now = DateTime.now();
    if (_productCache != null && _cacheTime != null && now.difference(_cacheTime!).inMinutes < 30) {
      return _productCache!;
    }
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

  /// 扫码/输入条码：先精确匹配；未命中按包含匹配（支持输条码后 4/6 位查询），多个候选弹窗选择
  Future<void> _handleBarcode(String raw) async {
    final barcode = raw.trim();
    if (barcode.isEmpty) return;
    try {
      // 1) 精确匹配（使用 30 分钟缓存）
      final products = await _products();
      final exact = products.where((p) => p.barcode == barcode).toList();
      if (exact.isNotEmpty) {
        _addItem(exact.first);
        return;
      }
      // 2) 模糊匹配：条码包含输入（后端 q 搜索，支持 4/6 位）
      final data = await ApiClient.get('product/list', query: {'items': 50, 'fields': 'barcode', 'q': barcode});
      final fuzzy = (data['result'] is List ? data['result'] as List : const [])
          .whereType<Map<String, dynamic>>()
          .map(Product.fromJson)
          .where((p) => p.barcode.contains(barcode))
          .toList();
      if (fuzzy.isEmpty) {
        if (!mounted) return;
        toast(context, '未找到条码 $barcode 的商品，请先在产品管理中录入', isError: true);
        return;
      }
      if (fuzzy.length == 1) {
        _addItem(fuzzy.first);
        return;
      }
      final picked = await pickProductDialog(context, fuzzy);
      if (picked != null) _addItem(picked);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    }
  }

  void _addItem(Product p) {
    setState(() {
      _lineVersion++;
      final exist = _items.where((e) => e.productId == p.id || (e.barcode.isNotEmpty && e.barcode == p.barcode)).toList();
      if (exist.isNotEmpty) {
        exist.first.quantity = exist.first.quantity + 1;
        toast(context, '「${p.name}」数量 +1（现 ${exist.first.quantity}）');
      } else {
        _items.add(SaleItem(
          productId: p.id,
          barcode: p.barcode,
          name: p.name,
          quantity: 1,
          price: p.retailPrice,
          stock: p.stock,
        ));
        toast(context, '已添加「${p.name}」（可用库存 ${p.stock}）');
      }
    });
  }

  /// 手工输入条码弹窗
  Future<void> _manualBarcode() async {
    final ctrl = TextEditingController();
    final barcode = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('输入条码'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          decoration: const InputDecoration(hintText: '扫描或输入商品条码'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(c, ctrl.text.trim()), child: const Text('确定')),
        ],
      ),
    );
    ctrl.dispose();
    if (barcode != null && barcode.isNotEmpty) await _handleBarcode(barcode);
  }

  /// 选择客户
  Future<void> _pickClient() async {
    final client = await Navigator.of(context).push<Client>(
      MaterialPageRoute(builder: (_) => const _ClientPicker()),
    );
    if (client != null) {
      setState(() {
        _clientId = client.id;
        _clientName = client.name;
      });
    }
  }

  Future<void> _submit() async {
    // 前端校验：客户必选、明细非空、每行数量/价格合法
    if (_clientId == null) {
      toast(context, '请先选择客户', isError: true);
      return;
    }
    if (_items.isEmpty) {
      toast(context, '销售明细不能为空', isError: true);
      return;
    }
    for (var i = 0; i < _items.length; i++) {
      final it = _items[i];
      if (it.quantity <= 0 || it.quantity != it.quantity.roundToDouble()) {
        toast(context, '第 ${i + 1} 行数量必须为正整数', isError: true);
        return;
      }
      if (it.price < 0) {
        toast(context, '第 ${i + 1} 行单价不能为负数', isError: true);
        return;
      }
      if (it.stock > 0 && it.quantity > it.stock) {
        toast(context, '第 ${i + 1} 行「${it.name}」数量超过可用库存（${it.stock}），请调整', isError: true);
        return;
      }
    }
    setState(() => _submitting = true);
    try {
      await ApiClient.post('sale/create', {
        'client': _clientId,
        'items': _items.map((e) => e.toJson()).toList(),
        'note': _noteCtrl.text.trim(),
      });
      await DraftDb.clearDraft(_draftType);
      // 出库后库存已变，缓存作废
      _productCache = null;
      _cacheTime = null;
      if (!mounted) return;
      toast(context, '销售单提交成功');
      Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
      // 提交失败：保留草稿（已自动保存）
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  num get _total => _items.fold(0, (sum, e) => sum + e.amount);

  @override
  Widget build(BuildContext context) {
    return PopScope(
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _saveDraft();
      },
      child: Scaffold(
        appBar: AppBar(
          title: const Text('开销售单'),
          leading: IconButton(
            icon: const Icon(Icons.arrow_back),
            onPressed: _onBack,
          ),
        ),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            // 客户选择
            Card(
              child: ListTile(
                leading: const Icon(Icons.person_outline),
                title: Text(_clientName.isEmpty ? '选择客户 *' : _clientName),
                subtitle: Text(_clientName.isEmpty ? '必选' : '点击更换'),
                trailing: const Icon(Icons.chevron_right),
                onTap: _pickClient,
              ),
            ),
            const SizedBox(height: 12),
            // 明细
            Row(
              children: [
                const Text('销售明细', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                const Spacer(),
                IconButton(
                  tooltip: '扫码录入',
                  onPressed: () => _openScanner(),
                  icon: const Icon(Icons.qr_code_scanner, color: Color(0xFF1668DC)),
                ),
                IconButton(
                  tooltip: '输入条码',
                  onPressed: _manualBarcode,
                  icon: const Icon(Icons.keyboard, color: Color(0xFF1668DC)),
                ),
              ],
            ),
            if (_items.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 24),
                child: emptyView('点击右上角扫码或输入条码添加商品', icon: Icons.qr_code_scanner),
              )
            else
              ..._items.asMap().entries.map((entry) {
                final i = entry.key;
                final it = entry.value;
                return _SaleLineCard(
                  key: ValueKey('s${_lineVersion}_${it.productId}'),
                  item: it,
                  index: i,
                  onDelete: () => setState(() {
                    _lineVersion++;
                    _items.removeAt(i);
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
                  : const Text('提交销售单', style: TextStyle(fontSize: 16)),
            ),
            const SizedBox(height: 8),
            Text(
              '填写中退出会自动保存草稿，提交成功后清除；提交失败草稿保留',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 11.5, color: Colors.grey.shade600),
            ),
          ],
        ),
      ),
    );
  }

  /// 全屏扫码（mobile_scanner），相机不可用时手动输入条码兜底
  void _openScanner() {
    Navigator.of(context)
        .push<String>(MaterialPageRoute(builder: (_) => const BarcodeScannerPage()))
        .then((raw) {
      if (raw != null && raw.isNotEmpty) _handleBarcode(raw);
    });
  }
}

/// 销售明细行：数量/单价可编辑（自带输入框状态）
class _SaleLineCard extends StatefulWidget {
  final SaleItem item;
  final int index;
  final VoidCallback onDelete;
  const _SaleLineCard({super.key, required this.item, required this.index, required this.onDelete});

  @override
  State<_SaleLineCard> createState() => _SaleLineCardState();
}

class _SaleLineCardState extends State<_SaleLineCard> {
  late final TextEditingController _qty = TextEditingController(text: '${widget.item.quantity}');
  late final TextEditingController _price = TextEditingController(text: '${widget.item.price}');

  @override
  void dispose() {
    _qty.dispose();
    _price.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final it = widget.item;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.all(10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text('${widget.index + 1}. ${it.name}', style: const TextStyle(fontWeight: FontWeight.w600)),
                ),
                IconButton(
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.delete_outline, color: Colors.redAccent, size: 20),
                  onPressed: widget.onDelete,
                ),
              ],
            ),
            if (it.barcode.isNotEmpty)
              Text('条码 ${it.barcode}', style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
            if (it.stock >= 0)
              Text('可用库存 ${it.stock}', style: TextStyle(fontSize: 12, color: it.quantity > it.stock ? Colors.red.shade700 : Colors.orange.shade800)),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _qty,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: '数量', isDense: true, border: OutlineInputBorder()),
                    onChanged: (v) => it.quantity = num.tryParse(v.trim()) ?? 0,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    controller: _price,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: '单价', isDense: true, border: OutlineInputBorder()),
                    onChanged: (v) => it.price = num.tryParse(v.trim()) ?? 0,
                  ),
                ),
                const SizedBox(width: 8),
                SizedBox(
                  width: 90,
                  child: Text('小计\n¥${it.amount.toStringAsFixed(2)}',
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

/// 客户选择（滚动追加式分页：新页追加到列表尾部，不覆盖已加载数据）
class _ClientPicker extends StatefulWidget {
  const _ClientPicker();

  @override
  State<_ClientPicker> createState() => _ClientPickerState();
}

class _ClientPickerState extends State<_ClientPicker> {
  static const _pageSize = 30;

  bool _loading = true;
  bool _loadingMore = false;
  String? _error;
  List<Client> _list = [];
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

  /// 首屏 / 下拉刷新：从第 1 页重新加载（覆盖列表）
  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('client/list', query: {
        'page': 1,
        'items': _pageSize,
        'sortBy': 'name',
        'sortValue': 'asc',
      });
      final result = data['result'];
      final pagination = data['pagination'] is Map ? data['pagination'] as Map : const {};
      setState(() {
        _list = (result is List ? result : const [])
            .whereType<Map<String, dynamic>>()
            .map(Client.fromJson)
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

  /// 滚动到底：拉下一页并追加（_loadingMore 防重入，避免重复请求与列表被覆盖）
  Future<void> _loadMore() async {
    if (_loadingMore || _loading || _page >= _pages) return;
    _loadingMore = true;
    if (mounted) setState(() {});
    try {
      final next = _page + 1;
      final data = await ApiClient.get('client/list', query: {
        'page': next,
        'items': _pageSize,
        'sortBy': 'name',
        'sortValue': 'asc',
      });
      final result = data['result'];
      final rows = (result is List ? result : const [])
          .whereType<Map<String, dynamic>>()
          .map(Client.fromJson)
          .toList();
      if (!mounted) return;
      setState(() {
        _list = [..._list, ...rows];
        _page = next;
      });
    } on ApiException {
      // 加载更多失败静默，用户继续滚动会重试
    } finally {
      _loadingMore = false;
      if (mounted) setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('选择客户')),
      body: _loading
          ? loadingView()
          : _error != null
              ? errorView(_error!, _load)
              : _list.isEmpty
                  ? emptyView('暂无客户，请先在网页端添加')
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
                          final cl = _list[i];
                          return ListTile(
                            title: Text(cl.name),
                            subtitle: Text([if (cl.company.isNotEmpty) cl.company, if (cl.phone.isNotEmpty) cl.phone].join(' · ')),
                            onTap: () => Navigator.pop(context, cl),
                          );
                        },
                      ),
                    ),
    );
  }
}
