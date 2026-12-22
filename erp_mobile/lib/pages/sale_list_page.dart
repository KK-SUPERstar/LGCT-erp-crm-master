import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api_client.dart';
import '../core/app_state.dart';
import '../core/draft_db.dart';
import '../models/models.dart';
import '../widgets/common.dart';
import 'sale_create_page.dart';
import 'sale_detail_page.dart' show SaleDetailPage;

/// 销售单列表：分页 + 草稿提示 + 新建
class SaleListPage extends StatefulWidget {
  const SaleListPage({super.key});

  @override
  State<SaleListPage> createState() => _SaleListPageState();
}

class _SaleListPageState extends State<SaleListPage> {
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;
  List<Sale> _list = [];
  int _page = 1;
  int _pages = 1;
  int _total = 0;
  bool _hasDraft = false;
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
    _load();
    _checkDraft();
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

  Future<void> _checkDraft() async {
    _hasDraft = await DraftDb.hasDraft('sale');
    if (mounted) setState(() {});
  }

  /// 首屏 / 下拉刷新 / 新建后回列表：从第 1 页重新加载
  Future<void> _load({bool reset = false}) async {
    if (reset) _page = 1;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('sale/list', query: {
        'page': _page,
        'items': 20,
        'sortBy': 'number',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final pagination = data['pagination'] is Map ? data['pagination'] as Map : const {};
      final rows = result is List ? result : const [];
      setState(() {
        _list = rows.whereType<Map<String, dynamic>>().map(Sale.fromJson).toList();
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

  /// 滚动到底：追加下一页（防重入）
  Future<void> _loadMore() async {
    if (_loadingMore || _loading || _page >= _pages) return;
    _loadingMore = true;
    if (mounted) setState(() {});
    try {
      final next = _page + 1;
      final data = await ApiClient.get('sale/list', query: {
        'page': next,
        'items': 20,
        'sortBy': 'number',
        'sortValue': 'desc',
      });
      final result = data['result'];
      final rows = (result is List ? result : const [])
          .whereType<Map<String, dynamic>>()
          .map(Sale.fromJson)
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
      MaterialPageRoute(builder: (_) => const SaleCreatePage()),
    );
    if (done == true) _load(reset: true);
    _checkDraft();
  }

  @override
  Widget build(BuildContext context) {
    // 财务角色没有 sale 模块但需要查单收款，因此列表对 finance 可见，
    // 开单入口仍只对 sale 模块开放（与后端写接口校验一致）
    final canCreate = context.watch<AppState>().user?.can('sale') ?? false;
    return Scaffold(
      appBar: AppBar(
        title: const Text('销售单'),
        actions: [
          if (canCreate)
            IconButton(
              icon: const Icon(Icons.add),
              tooltip: '开销售单',
              onPressed: _openCreate,
            ),
        ],
      ),
      floatingActionButton: canCreate && _hasDraft
          ? FloatingActionButton.extended(
              heroTag: 'draft',
              onPressed: _openCreate,
              icon: const Icon(Icons.edit_note),
              label: const Text('继续填写草稿'),
            )
          : null,
      body: Column(
        children: [
          if (canCreate && _hasDraft)
            Material(
              color: Colors.amber.shade50,
              child: ListTile(
                dense: true,
                leading: const Icon(Icons.edit_note, color: Colors.amber),
                title: const Text('有未提交的销售单草稿'),
                trailing: TextButton(onPressed: _openCreate, child: const Text('继续填写')),
              ),
            ),
          Expanded(
            child: _loading && _list.isEmpty
                ? loadingView()
                : _error != null && _list.isEmpty
                    ? errorView(_error!, () => _load(reset: true))
                    : _list.isEmpty
                        ? emptyView('暂无销售单')
                        : RefreshIndicator(
                            onRefresh: () => _load(reset: true),
                            child: ListView.separated(
                              controller: _scroll,
                              itemCount: _list.length + 1,
                              separatorBuilder: (_, __) => const Divider(height: 1),
                              itemBuilder: (c, i) {
                                if (i == _list.length) {
                                  return pagedFooter(
                                    loadingMore: _loadingMore,
                                    hasMore: _page < _pages,
                                    endedText: '共 $_total 张',
                                  );
                                }
                                final s = _list[i];
                                final unpaid = s.outstanding > 0.005;
                                return ListTile(
                                  onTap: () async {
                                    await Navigator.of(context).push(
                                      MaterialPageRoute(
                                        builder: (_) => SaleDetailPage(saleId: s.id, initial: s),
                                      ),
                                    );
                                    // 详情页可能发生收款，回来无条件刷新一次
                                    _load(reset: true);
                                  },
                                  title: Text(
                                    '#${s.number}  ${s.clientName}',
                                    style: const TextStyle(fontWeight: FontWeight.w600),
                                  ),
                                  subtitle: Text(
                                    [
                                      s.items.isNotEmpty ? '${s.items.length} 项' : '0 项',
                                      if (unpaid) '待收 ¥${money(s.outstanding)}',
                                      s.note.isNotEmpty ? s.note : '',
                                    ].where((e) => e.isNotEmpty).join(' · '),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(color: unpaid ? Colors.orange.shade800 : null),
                                  ),
                                  trailing: Column(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    crossAxisAlignment: CrossAxisAlignment.end,
                                    children: [
                                      Text('¥${money(s.totalAmount)}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                                      Text(fmtDateTime(s.date), style: TextStyle(fontSize: 11, color: Colors.grey.shade600)),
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
