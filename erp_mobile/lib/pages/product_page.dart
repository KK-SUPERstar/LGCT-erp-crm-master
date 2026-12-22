import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../models/models.dart';
import '../widgets/common.dart';

/// 产品管理：分页列表 + 搜索 + 新增/编辑/删除（表单前端校验）
class ProductPage extends StatefulWidget {
  const ProductPage({super.key});

  @override
  State<ProductPage> createState() => _ProductPageState();
}

class _ProductPageState extends State<ProductPage> {
  final _searchCtrl = TextEditingController();
  final _scrollCtrl = ScrollController();

  bool _loading = true;
  String? _error;
  List<Product> _list = [];
  int _page = 1;
  int _pages = 1;
  int _total = 0;

  @override
  void initState() {
    super.initState();
    _load();
    _scrollCtrl.addListener(() {
      if (_scrollCtrl.position.pixels >= _scrollCtrl.position.maxScrollExtent - 200) {
        _loadMore();
      }
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _load({bool reset = false}) async {
    if (reset) {
      _page = 1;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('product/list', query: {
        'page': _page,
        'items': 20,
        'q': _searchCtrl.text.trim(),
        'fields': 'name,barcode,category',
        'sortBy': 'created',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final pagination = data['pagination'] is Map ? data['pagination'] as Map : const {};
      final rows = result is List ? result : const [];
      final items = rows.whereType<Map<String, dynamic>>().map(Product.fromJson).toList();
      setState(() {
        _list = reset ? items : [..._list, ...items];
        _page = pagination['page'] is num ? (pagination['page'] as num).toInt() : _page;
        _pages = pagination['pages'] is num ? (pagination['pages'] as num).toInt() : _page;
        _total = pagination['count'] is num ? (pagination['count'] as num).toInt() : _total;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  void _loadMore() {
    if (_loading || _page >= _pages) return;
    _page++;
    _load();
  }

  Future<void> _openEditor([Product? product]) async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => ProductEditPage(product: product),
    ));
    if (saved == true) _load(reset: true);
  }

  Future<void> _delete(Product p) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('删除产品'),
        content: Text('确定删除「${p.name}」吗？此操作不可恢复。'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('取消')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.pop(c, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiClient.delete('product/delete/${p.id}');
      toast(context, '已删除');
      _load(reset: true);
    } on ApiException catch (e) {
      toast(context, e.message, isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('产品管理'),
        actions: [
          IconButton(
            icon: const Icon(Icons.add),
            tooltip: '新增产品',
            onPressed: () => _openEditor(),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _searchCtrl,
                    decoration: const InputDecoration(
                      hintText: '搜索名称/条码/分类',
                      prefixIcon: Icon(Icons.search),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                    onSubmitted: (_) => _load(reset: true),
                  ),
                ),
                const SizedBox(width: 8),
                FilledButton.tonal(onPressed: () => _load(reset: true), child: const Text('搜索')),
              ],
            ),
          ),
          Expanded(
            child: _loading && _list.isEmpty
                ? loadingView()
                : _error != null && _list.isEmpty
                    ? errorView(_error!, () => _load(reset: true))
                    : _list.isEmpty
                        ? emptyView('暂无产品')
                        : RefreshIndicator(
                            onRefresh: () => _load(reset: true),
                            child: ListView.separated(
                              controller: _scrollCtrl,
                              itemCount: _list.length + 1,
                              separatorBuilder: (_, __) => const Divider(height: 1),
                              itemBuilder: (c, i) {
                                if (i == _list.length) {
                                  return Padding(
                                    padding: const EdgeInsets.all(12),
                                    child: Center(
                                      child: _page >= _pages
                                          ? Text('共 $_total 条', style: TextStyle(color: Colors.grey.shade500, fontSize: 12))
                                          : const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5)),
                                    ),
                                  );
                                }
                                final p = _list[i];
                                return ListTile(
                                  onTap: () => _openEditor(p),
                                  title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                                  subtitle: Text(
                                    [if (p.barcode.isNotEmpty) '条码 ${p.barcode}', if (p.category.isNotEmpty) p.category, if (p.unit.isNotEmpty) p.unit].join(' · '),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  trailing: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Column(
                                        mainAxisAlignment: MainAxisAlignment.center,
                                        crossAxisAlignment: CrossAxisAlignment.end,
                                        children: [
                                          Text('库存 ${p.stock}', style: TextStyle(fontSize: 13, color: p.lowStock ? Colors.red : Colors.blueGrey.shade700)),
                                          Text('¥${p.retailPrice}', style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
                                        ],
                                      ),
                                      IconButton(
                                        icon: const Icon(Icons.delete_outline, color: Colors.redAccent),
                                        onPressed: () => _delete(p),
                                      ),
                                    ],
                                  ),
                                );
                              },
                            ),
                          ),
          ),
        ],
      ),
    );
  }
}

/// 产品新增/编辑表单（必填 + 数字范围校验）
class ProductEditPage extends StatefulWidget {
  final Product? product;
  const ProductEditPage({super.key, this.product});

  @override
  State<ProductEditPage> createState() => _ProductEditPageState();
}

class _ProductEditPageState extends State<ProductEditPage> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _barcode;
  late final TextEditingController _category;
  late final TextEditingController _unit;
  late final TextEditingController _costPrice; // 进价
  late final TextEditingController _retailPrice; // 零售价
  late final TextEditingController _minStock;
  late final TextEditingController _description;
  bool _saving = false;

  bool get _isEdit => widget.product != null;

  @override
  void initState() {
    super.initState();
    final p = widget.product;
    _name = TextEditingController(text: p?.name ?? '');
    _barcode = TextEditingController(text: p?.barcode ?? '');
    _category = TextEditingController(text: p?.category ?? '');
    _unit = TextEditingController(text: p?.unit ?? '');
    _costPrice = TextEditingController(text: p == null ? '' : '${p.costPrice}');
    _retailPrice = TextEditingController(text: p == null ? '' : '${p.retailPrice}');
    _minStock = TextEditingController(text: p == null ? '' : '${p.minStock}');
    _description = TextEditingController(text: p?.description ?? '');
  }

  @override
  void dispose() {
    _name.dispose();
    _barcode.dispose();
    _category.dispose();
    _unit.dispose();
    _costPrice.dispose();
    _retailPrice.dispose();
    _minStock.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _scanBarcode() async {
    final code = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => const BarcodeScannerPage()),
    );
    if (code != null && code.isNotEmpty && mounted) {
      setState(() => _barcode.text = code);
    }
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _saving = true);
    final body = {
      'name': _name.text.trim(),
      'barcode': _barcode.text.trim(),
      'category': _category.text.trim(),
      'unit': _unit.text.trim(),
      'costPrice': num.tryParse(_costPrice.text.trim()) ?? 0,
      'retailPrice': num.tryParse(_retailPrice.text.trim()) ?? 0,
      'unitPrice': num.tryParse(_costPrice.text.trim()) ?? 0,
      'minStock': num.tryParse(_minStock.text.trim()) ?? 0,
      'description': _description.text.trim(),
    };
    try {
      if (_isEdit) {
        await ApiClient.patch('product/update/${widget.product!.id}', body);
      } else {
        await ApiClient.post('product/create', body);
      }
      if (!mounted) return;
      toast(context, _isEdit ? '已保存' : '已新增');
      Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.message, isError: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_isEdit ? '编辑产品' : '新增产品')),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextFormField(
              controller: _name,
              decoration: const InputDecoration(labelText: '产品名称 *', border: OutlineInputBorder()),
              validator: (v) => Validators.required(v, '产品名称'),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _barcode,
              decoration: InputDecoration(
                labelText: '条码',
                hintText: '扫码或手工输入',
                border: const OutlineInputBorder(),
                suffixIcon: IconButton(
                  tooltip: '扫码',
                  icon: const Icon(Icons.qr_code_scanner),
                  onPressed: _scanBarcode,
                ),
              ),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: _category,
                    decoration: const InputDecoration(labelText: '分类', border: OutlineInputBorder()),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextFormField(
                    controller: _unit,
                    decoration: const InputDecoration(labelText: '单位', hintText: '如 件/箱', border: OutlineInputBorder()),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: _costPrice,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: '进价 *', border: OutlineInputBorder()),
                    validator: (v) => Validators.nonNegative(v, '进价'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextFormField(
                    controller: _retailPrice,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: '零售价 *', border: OutlineInputBorder()),
                    validator: (v) => Validators.nonNegative(v, '零售价'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                // 库存只读：只能通过库存管理的出入库调整，避免绕过流水直接改数
                if (_isEdit) ...[
                  Expanded(
                    child: InputDecorator(
                      decoration: const InputDecoration(
                        labelText: '当前库存',
                        border: OutlineInputBorder(),
                        filled: true,
                      ),
                      child: Text(
                        '${widget.product!.stock}',
                        style: TextStyle(
                          fontSize: 15,
                          color: widget.product!.lowStock ? Colors.red : Colors.black87,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                ],
                Expanded(
                  child: TextFormField(
                    controller: _minStock,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: '库存预警线', border: OutlineInputBorder()),
                    validator: (v) => Validators.nonNegative(v ?? '0', '库存预警线'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                Icon(Icons.info_outline, size: 14, color: Colors.grey.shade600),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    _isEdit ? '库存不能在此修改，请到「库存管理」做入库/出库调整' : '新商品库存默认为 0，入库请走「库存管理」或采购入库',
                    style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _description,
              maxLines: 2,
              decoration: const InputDecoration(labelText: '备注', border: OutlineInputBorder()),
            ),
            const SizedBox(height: 24),
            FilledButton(
              onPressed: _saving ? null : _save,
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
              child: _saving
                  ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white))
                  : const Text('保存'),
            ),
          ],
        ),
      ),
    );
  }
}
