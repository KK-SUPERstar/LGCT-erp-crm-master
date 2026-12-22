import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../models/models.dart';
import '../widgets/common.dart';

/// 库存管理：商品库存（可入库/出库调整）+ 出入库流水 + 库存预警
class InventoryPage extends StatefulWidget {
  const InventoryPage({super.key});

  @override
  State<InventoryPage> createState() => _InventoryPageState();
}

class _InventoryPageState extends State<InventoryPage> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('库存管理'),
          bottom: TabBar(
            onTap: (i) => setState(() => _tab = i),
            tabs: const [Tab(text: '商品库存'), Tab(text: '出入库流水'), Tab(text: '库存预警')],
          ),
        ),
        body: _tab == 0
            ? const _StockList()
            : _tab == 1
                ? const _InventoryFlow()
                : const _StockAlert(),
      ),
    );
  }
}

/// 商品库存列表（分页 + 滚动加载），点击行可入库/出库调整库存
class _StockList extends StatefulWidget {
  const _StockList();

  @override
  State<_StockList> createState() => _StockListState();
}

class _StockListState extends State<_StockList> {
  bool _loading = true;
  String? _error;
  List<Product> _list = [];
  int _page = 1;
  int _pages = 1;
  bool _loadingMore = false;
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
    if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) {
      _loadMore();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('product/list', query: {
        'page': 1,
        'items': 20,
        'sortBy': 'created',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final pagination = data['pagination'] is Map ? data['pagination'] as Map : const {};
      setState(() {
        _list = (result is List ? result : const [])
            .whereType<Map<String, dynamic>>()
            .map(Product.fromJson)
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

  Future<void> _loadMore() async {
    if (_loadingMore || _page >= _pages) return;
    _loadingMore = true;
    try {
      final next = _page + 1;
      final data = await ApiClient.get('product/list', query: {
        'page': next,
        'items': 20,
        'sortBy': 'created',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final rows = (result is List ? result : const [])
          .whereType<Map<String, dynamic>>()
          .map(Product.fromJson)
          .toList();
      if (mounted) {
        setState(() {
          _list = [..._list, ...rows];
          _page = next;
        });
      }
    } on ApiException {
      // 滚动加载失败静默，下次滚动再试
    } finally {
      _loadingMore = false;
    }
  }

  /// 入库/出库调整库存
  Future<void> _adjust(Product p) async {
    String type = 'in';
    final qtyCtrl = TextEditingController();
    final noteCtrl = TextEditingController();
    final formKey = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, setLocal) => AlertDialog(
          title: Text('调整库存：${p.name}'),
          content: Form(
            key: formKey,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'in', label: Text('入库')),
                    ButtonSegment(value: 'out', label: Text('出库')),
                  ],
                  selected: {type},
                  onSelectionChanged: (s) => setLocal(() => type = s.first),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: qtyCtrl,
                  autofocus: true,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: '数量 *', border: OutlineInputBorder()),
                  validator: (v) => Validators.positiveInt(v, '数量'),
                ),
                const SizedBox(height: 8),
                TextFormField(
                  controller: noteCtrl,
                  decoration: const InputDecoration(labelText: '备注（可选）', border: OutlineInputBorder()),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c), child: const Text('取消')),
            FilledButton(
              onPressed: () {
                if (formKey.currentState!.validate()) Navigator.pop(c, true);
              },
              child: const Text('确定'),
            ),
          ],
        ),
      ),
    );
    // 必须在 dispose 之前取出输入值：控制器释放后再读 .text 会抛
    // "A TextEditingController was used after being disposed"，导致库存调整永远失败
    final qtyText = qtyCtrl.text.trim();
    final noteText = noteCtrl.text.trim();
    qtyCtrl.dispose();
    noteCtrl.dispose();
    if (ok != true || !mounted) return;
    try {
      await ApiClient.post('inventory/create', {
        'product': p.id,
        'type': type,
        'quantity': num.tryParse(qtyText) ?? 0,
        'note': noteText,
      });
      if (!mounted) return;
      toast(context, type == 'in' ? '入库成功，库存已更新' : '出库成功，库存已更新');
      _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return loadingView();
    if (_error != null) return errorView(_error!, _load);
    if (_list.isEmpty) return emptyView('暂无商品，请先在产品管理中录入');
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        controller: _scroll,
        itemCount: _list.length + 1,
        separatorBuilder: (_, __) => const Divider(height: 1),
        itemBuilder: (c, i) {
          if (i == _list.length) {
            return Padding(
              padding: const EdgeInsets.all(16),
              child: Center(
                child: _loadingMore
                    ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(_page >= _pages ? '已加载全部' : '上拉加载更多',
                        style: TextStyle(fontSize: 12, color: Colors.grey.shade500)),
              ),
            );
          }
          final p = _list[i];
          final low = p.stock <= p.minStock;
          return ListTile(
            leading: CircleAvatar(
              backgroundColor: (low ? Colors.red : Colors.blue).withValues(alpha: .1),
              child: Icon(low ? Icons.warning_amber_rounded : Icons.inventory_2_outlined,
                  color: low ? Colors.red : Colors.blue, size: 20),
            ),
            title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600)),
            subtitle: Text(
              [if (p.barcode.isNotEmpty) '条码 ${p.barcode}', if (p.category.isNotEmpty) p.category, if (p.unit.isNotEmpty) p.unit].join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            trailing: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text('库存 ${p.stock}', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: low ? Colors.red.shade700 : Colors.black87)),
                Text('预警线 ${p.minStock}', style: TextStyle(fontSize: 11, color: Colors.grey.shade500)),
              ],
            ),
            onTap: () => _adjust(p),
          );
        },
      ),
    );
  }
}

/// 出入库流水（分页）
class _InventoryFlow extends StatefulWidget {
  const _InventoryFlow();

  @override
  State<_InventoryFlow> createState() => _InventoryFlowState();
}

class _InventoryFlowState extends State<_InventoryFlow> {
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;
  List<Inventory> _list = [];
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

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('inventory/list', query: {
        'page': 1,
        'items': 20,
        'sortBy': 'created',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final pagination = data['pagination'] is Map ? data['pagination'] as Map : const {};
      setState(() {
        _list = (result is List ? result : const [])
            .whereType<Map<String, dynamic>>()
            .map(Inventory.fromJson)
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

  Future<void> _loadMore() async {
    if (_loadingMore || _loading || _page >= _pages) return;
    _loadingMore = true;
    if (mounted) setState(() {});
    try {
      final next = _page + 1;
      final data = await ApiClient.get('inventory/list', query: {
        'page': next,
        'items': 20,
        'sortBy': 'created',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final rows = (result is List ? result : const [])
          .whereType<Map<String, dynamic>>()
          .map(Inventory.fromJson)
          .toList();
      if (!mounted) return;
      setState(() {
        _list = [..._list, ...rows];
        _page = next;
      });
    } on ApiException {
      // 滚动加载失败静默，下次滚动再试
    } finally {
      _loadingMore = false;
      if (mounted) setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    // 首屏才显示骨架；下拉刷新时保留旧列表，避免列表闪空
    if (_loading && _list.isEmpty) return loadingView();
    if (_error != null && _list.isEmpty) return errorView(_error!, _load);
    if (_list.isEmpty) return emptyView('暂无出入库记录');
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        controller: _scroll,
        itemCount: _list.length + 1,
        separatorBuilder: (_, __) => const Divider(height: 1),
        itemBuilder: (c, i) {
          if (i == _list.length) {
            return pagedFooter(loadingMore: _loadingMore, hasMore: _page < _pages);
          }
          final it = _list[i];
          final isIn = it.type == 'in';
          return ListTile(
            leading: CircleAvatar(
              backgroundColor: (isIn ? Colors.green : Colors.orange).withValues(alpha: .12),
              child: Icon(isIn ? Icons.south : Icons.north, color: isIn ? Colors.green : Colors.orange, size: 20),
            ),
            title: Text(it.productName),
            subtitle: Text('${isIn ? '入库' : '出库'} ${it.quantity} · ${it.note.isEmpty ? '无备注' : it.note}',
                maxLines: 1, overflow: TextOverflow.ellipsis),
            trailing: Text(
              fmtDateTime(it.date),
              style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
            ),
          );
        },
      ),
    );
  }
}

/// 库存预警
class _StockAlert extends StatefulWidget {
  const _StockAlert();

  @override
  State<_StockAlert> createState() => _StockAlertState();
}

class _StockAlertState extends State<_StockAlert> {
  bool _loading = true;
  String? _error;
  List<Product> _list = [];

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
      final data = await ApiClient.get('product/stockAlert');
      final result = data['result'];
      setState(() {
        _list = (result is List ? result : const [])
            .whereType<Map<String, dynamic>>()
            .map(Product.fromJson)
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
    if (_loading) return loadingView();
    if (_error != null) return errorView(_error!, _load);
    if (_list.isEmpty) return emptyView('库存充足，无预警商品', icon: Icons.check_circle_outline);
    return ListView.separated(
      itemCount: _list.length,
      separatorBuilder: (_, __) => const Divider(height: 1),
      itemBuilder: (c, i) {
        final p = _list[i];
        return ListTile(
          leading: const CircleAvatar(
            backgroundColor: Color(0xFFFFF3E0),
            child: Icon(Icons.warning_amber_rounded, color: Colors.orange, size: 20),
          ),
          title: Text(p.name),
          subtitle: Text([if (p.barcode.isNotEmpty) '条码 ${p.barcode}', if (p.category.isNotEmpty) p.category].join(' · ')),
          trailing: Text(
            '库存 ${p.stock} / 预警线 ${p.minStock}',
            style: TextStyle(color: Colors.red.shade700, fontWeight: FontWeight.w600, fontSize: 13),
          ),
        );
      },
    );
  }
}
