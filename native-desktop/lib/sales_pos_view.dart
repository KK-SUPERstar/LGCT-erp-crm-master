import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'product_thumbnail.dart';
import 'theme.dart';

class SalesPosView extends StatefulWidget {
  const SalesPosView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesPosView> createState() => _SalesPosViewState();
}

class _SalesPosViewState extends State<SalesPosView> {
  final TextEditingController _search = TextEditingController();
  List<Map<String, dynamic>> _products = const [];
  List<Map<String, dynamic>> _clients = const [];
  List<Map<String, dynamic>> _paymentModes = const [];
  final Map<String, _CartLine> _cart = {};
  String _clientId = '';
  String _paymentModeId = '';
  bool _loading = true;
  bool _checkingOut = false;
  bool _paying = false;
  String? _error;
  Map<String, dynamic>? _createdSale;
  double _createdTotal = 0;

  @override
  void initState() {
    super.initState();
    _search.addListener(_onSearch);
    _load();
  }

  void _onSearch() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _search.dispose();
    for (final line in _cart.values) {
      line.qty.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final results = await Future.wait([
        widget.controller.api.getJson('product/list', query: {'items': '1000'}),
        widget.controller.api.getJson('client/listAll'),
        widget.controller.api.getJson('paymentmode/listAll'),
      ]);
      if (!mounted) return;
      final clients = financeRows(results[1]['result']);
      final modes = financeRows(results[2]['result'])
          .where((mode) => mode['enabled'] != false)
          .toList();
      setState(() {
        _products = financeRows(results[0]['result']);
        _clients = clients;
        _paymentModes = modes;
        _clientId =
            clients
                .firstWhere(
                  (client) => financeText(client['name'], fallback: '') == '散客',
                  orElse: () => clients.isEmpty
                      ? const <String, dynamic>{}
                      : clients.first,
                )['_id']
                ?.toString() ??
            '';
        _paymentModeId = modes.isEmpty
            ? ''
            : financeText(modes.first['_id'], fallback: '');
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  List<Map<String, dynamic>> get _filteredProducts {
    final keyword = _search.text.trim().toLowerCase();
    if (keyword.isEmpty) return _products;
    return _products.where((product) {
      return '${financeText(product['name'], fallback: '')}'
              '${financeText(product['barcode'], fallback: '')}'
          .toLowerCase()
          .contains(keyword);
    }).toList();
  }

  double get _total =>
      _cart.values.fold(0, (sum, line) => sum + line.price * line.quantity);

  /// 购物车内任一商品超出“现库存 - 已占用”即禁止结账。
  String? get _stockIssue {
    for (final line in _cart.values) {
      if (line.available <= 0) {
        return '「${line.name}」无可用库存';
      }
      if (line.quantity > line.available) {
        return '「${line.name}」库存不足：可用 ${formatQty(line.available)}，'
            '购物车 ${formatQty(line.quantity)}';
      }
    }
    return null;
  }

  bool get _hasStockIssue => _stockIssue != null;

  Future<void> _refreshProductStock() async {
    try {
      final json = await widget.controller.api.getJson(
        'product/list',
        query: {'items': '1000'},
      );
      if (!mounted) return;
      final products = financeRows(json['result']);
      final stockById = <String, double>{
        for (final product in products)
          financeText(
            product['_id'],
          ): (financeNum(product['stock']) - financeNum(product['reserved']))
              .clamp(0, double.infinity)
              .toDouble(),
      };
      setState(() {
        _products = products;
        for (final line in _cart.values) {
          line.available = stockById[line.productId] ?? 0;
        }
      });
    } on ApiException {
      // 刷新失败时保留原值，后端仍会做最终库存校验。
    }
  }

  void _add(Map<String, dynamic> product) {
    final id = financeText(product['_id']);
    final available =
        (financeNum(product['stock']) - financeNum(product['reserved'])).clamp(
          0,
          double.infinity,
        );
    if (available < 1) {
      setState(
        () => _error =
            '「${financeText(product['name'], fallback: '商品')}」可用库存不足 1 件，无法加入购物车',
      );
      return;
    }
    final existing = _cart[id];
    if (existing != null) {
      final next = existing.quantity + 1;
      if (next > existing.available) {
        setState(
          () => _error =
              '「${existing.name}」可用库存仅 ${formatQty(existing.available)}，不能继续增加',
        );
        return;
      }
      existing.qty.text = '$next';
    } else {
      _cart[id] = _CartLine(
        productId: id,
        name: financeText(product['name'], fallback: '商品'),
        price: financeNum(product['retailPrice']),
        available: available.toDouble(),
      );
    }
    setState(() => _error = null);
  }

  void _change(String id, double delta) {
    final line = _cart[id];
    if (line == null) return;
    final next = line.quantity + delta;
    if (next <= 0) {
      line.qty.dispose();
      _cart.remove(id);
    } else if (delta > 0 && next > line.available) {
      setState(
        () => _error = '「${line.name}」可用库存仅 ${formatQty(line.available)}，已达上限',
      );
      return;
    } else {
      line.qty.text = '$next';
    }
    setState(() => _error = null);
  }

  void _clearCart() {
    for (final line in _cart.values) {
      line.qty.dispose();
    }
    _cart.clear();
  }

  Future<void> _checkout() async {
    if (_clientId.isEmpty) {
      setState(() => _error = '请选择客户');
      return;
    }
    if (_cart.isEmpty) {
      setState(() => _error = '购物车为空');
      return;
    }
    final stockIssue = _stockIssue;
    if (stockIssue != null) {
      setState(() => _error = stockIssue);
      return;
    }
    setState(() {
      _checkingOut = true;
      _error = null;
    });
    try {
      final json = await widget.controller.api.postJson(
        'sale/create',
        body: {
          'client': _clientId,
          'items': [
            for (final line in _cart.values)
              {
                'product': line.productId,
                'quantity': line.quantity,
                'price': line.price,
              },
          ],
          'date': DateTime.now().toUtc().toIso8601String(),
          'autoReceivableConfirm': true,
        },
      );
      if (!mounted) return;
      final result = financeMap(json['result']);
      setState(() {
        _createdSale = result;
        _createdTotal = _total;
        _checkingOut = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.message.contains('库存不足') || e.message.contains('可用库存')) {
        await _refreshProductStock();
      }
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _checkingOut = false;
      });
    }
  }

  Future<void> _pay() async {
    final sale = _createdSale;
    if (sale == null || _paying) return;
    if (_paymentModeId.isEmpty) {
      setState(() => _error = '请选择收款方式');
      return;
    }
    final mode = _paymentModes.firstWhere(
      (mode) => financeText(mode['_id']) == _paymentModeId,
      orElse: () => const <String, dynamic>{},
    );
    final modeName = financeText(mode['name'], fallback: '');
    final online = const [
      '微信',
      '支付宝',
      '银联',
      'wechat',
      'alipay',
      'unionpay',
    ].any((token) => modeName.toLowerCase().contains(token.toLowerCase()));
    setState(() {
      _paying = true;
      _error = null;
    });
    try {
      if (online) {
        final json = await widget.controller.api.postJson(
          'payment/gateway/pay',
          body: {
            'channel': modeName,
            'sale': financeText(sale['_id']),
            'client': _clientId,
            'amount': _createdTotal,
            'paymentMode': _paymentModeId,
            'description': 'POS 收银 单号#${financeNumberText(sale['number'])}',
          },
        );
        final result = financeMap(json['result']);
        if (financeText(result['status'], fallback: 'pending') != 'success') {
          throw ApiException(
            financeText(
              result['message'],
              fallback: '$modeName 支付通道尚未开通，请改用现金/本地记账',
            ),
          );
        }
      } else {
        await widget.controller.api.postJson(
          'payment/create',
          body: {
            'sale': financeText(sale['_id']),
            'client': _clientId,
            'amount': _createdTotal,
            'paymentMode': _paymentModeId,
            'date': DateTime.now().toUtc().toIso8601String(),
            'description': 'POS 收银 单号#${financeNumberText(sale['number'])}',
          },
        );
      }
      if (!mounted) return;
      _finishSale(paid: true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _paying = false;
        _error = e.message;
      });
    }
  }

  void _finishSale({required bool paid}) {
    if (paid) {
      _snack('收款成功，销售单已完成');
    }
    setState(() {
      _createdSale = null;
      _createdTotal = 0;
      _paying = false;
      _checkingOut = false;
      _clearCart();
      _paymentModeId = _paymentModes.isEmpty
          ? ''
          : financeText(_paymentModes.first['_id'], fallback: '');
      _error = null;
    });
    widget.controller.refreshFinanceSummary();
    _refreshProductStock();
  }

  Future<void> _abandonSale() async {
    final sale = _createdSale;
    if (sale == null) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('取消本单'),
        content: const Text(
          '本单尚未收款。取消后会删除销售单并回滚库存与出库流水，是否继续？',
          style: TextStyle(height: 1.6),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('继续收款'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('取消本单'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await _deleteCreatedSale();
  }

  Future<void> _deleteCreatedSale() async {
    final sale = _createdSale;
    if (sale == null) return;
    try {
      await widget.controller.api.deleteJson(
        'sale/delete/${financeText(sale['_id'])}',
      );
      if (!mounted) return;
      _snack('本单已取消，库存已回滚');
      _finishSale(paid: false);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = '作废本单失败：${e.message}');
    }
  }

  Future<void> _completeWithoutPay() async {
    final sale = _createdSale;
    if (sale == null) return;
    try {
      await widget.controller.api.deleteJson(
        'sale/delete/${financeText(sale['_id'])}',
      );
      if (!mounted) return;
      _snack('本单未收款，已作废并回滚库存');
      _finishSale(paid: false);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = '作废本单失败：${e.message}');
    }
  }

  void _snack(String message, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        width: 420,
        backgroundColor: error ? AppColors.danger : AppColors.ink,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const FinanceModuleHeader(
          title: '前台收银',
          subtitle: '商品加入购物车，选择客户与收款方式后结账；建单即扣库存',
        ),
        const SizedBox(height: 10),
        Expanded(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: _productArea()),
              const SizedBox(width: 12),
              SizedBox(width: 350, child: _cartArea()),
            ],
          ),
        ),
      ],
    );
  }

  Widget _productArea() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          height: 38,
          child: TextField(
            controller: _search,
            style: const TextStyle(fontSize: 12.5),
            decoration: const InputDecoration(
              hintText: '搜索商品名称或条码…',
              prefixIcon: Icon(Icons.search_rounded, size: 17),
              contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            ),
          ),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: _loading
              ? const FinanceEmpty(title: '正在加载商品', loading: true)
              : _error != null && _products.isEmpty
              ? FinanceEmpty(
                  title: '商品加载失败',
                  description: _error!,
                  icon: Icons.cloud_off_outlined,
                )
              : _filteredProducts.isEmpty
              ? const FinanceEmpty(
                  title: '没有匹配的商品',
                  description: '更换关键词，或在商品管理中补充商品',
                )
              : GridView.builder(
                  scrollCacheExtent: const ScrollCacheExtent.pixels(140),
                  padding: const EdgeInsets.only(bottom: 4),
                  gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                    maxCrossAxisExtent: 220,
                    mainAxisExtent: 120,
                    crossAxisSpacing: 8,
                    mainAxisSpacing: 8,
                  ),
                  itemCount: _filteredProducts.length,
                  itemBuilder: (context, index) =>
                      _productCard(_filteredProducts[index]),
                ),
        ),
      ],
    );
  }

  Widget _productCard(Map<String, dynamic> product) {
    final stock =
        financeNum(product['stock']) - financeNum(product['reserved']);
    final sellable = stock >= 1;
    final inCart = _cart.containsKey(financeText(product['_id']));
    return Material(
      color: sellable ? AppColors.surface : AppColors.surfaceAlt,
      borderRadius: BorderRadius.circular(9),
      child: InkWell(
        borderRadius: BorderRadius.circular(9),
        onTap: sellable ? () => _add(product) : null,
        child: Container(
          padding: const EdgeInsets.fromLTRB(11, 9, 11, 8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(9),
            border: Border.all(
              color: inCart ? const Color(0xFFB9D0F5) : AppColors.border,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ProductThumbnail(
                    controller: widget.controller,
                    imageKey: financeText(product['image'], fallback: ''),
                    size: 44,
                    radius: 7,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      financeText(product['name'], fallback: '商品'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        height: 1.28,
                      ),
                    ),
                  ),
                ],
              ),
              const Spacer(),
              Text(
                financeText(product['barcode'], fallback: ''),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppText.number.copyWith(
                  fontSize: 9,
                  color: AppColors.faint,
                ),
              ),
              const SizedBox(height: 3),
              Row(
                children: [
                  Text(
                    formatMoney(financeNum(product['retailPrice'])),
                    style: AppText.number.copyWith(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: AppColors.brand,
                    ),
                  ),
                  const Spacer(),
                  Text(
                    sellable
                        ? '库存 ${formatQty(stock)}'
                        : stock > 0
                        ? '库存不足 1 件'
                        : '无可用库存',
                    style: TextStyle(
                      fontSize: 9,
                      color: sellable ? AppColors.faint : AppColors.danger,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _cartArea() {
    final warning = _stockIssue ?? _error;
    return FinancePane(
      padding: const EdgeInsets.fromLTRB(13, 11, 13, 11),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(
                Icons.shopping_cart_outlined,
                size: 17,
                color: AppColors.brand,
              ),
              const SizedBox(width: 6),
              const Text(
                '购物车',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
              ),
              const Spacer(),
              FinancePill(text: '${_cart.length} 种', tone: FinanceTone.brand),
            ],
          ),
          const SizedBox(height: 10),
          _labeledDropdown(
            label: '客户',
            value: _clientId,
            items: [
              for (final client in _clients)
                (financeText(client['_id']), financeText(client['name'])),
            ],
            onChanged: (value) => setState(() => _clientId = value),
          ),
          const SizedBox(height: 8),
          _labeledDropdown(
            label: '收款方式',
            value: _paymentModeId,
            items: [
              for (final mode in _paymentModes)
                (financeText(mode['_id']), financeText(mode['name'])),
            ],
            onChanged: (value) => setState(() => _paymentModeId = value),
          ),
          const SizedBox(height: 10),
          Expanded(
            child: _cart.isEmpty
                ? Container(
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: AppColors.surfaceAlt,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: const Text(
                      '购物车为空\n点击左侧商品加入',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 11,
                        color: AppColors.faint,
                        height: 1.7,
                      ),
                    ),
                  )
                : Scrollbar(
                    child: ListView.separated(
                      itemCount: _cart.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 6),
                      itemBuilder: (context, index) {
                        final line = _cart.values.elementAt(index);
                        return _cartRow(line);
                      },
                    ),
                  ),
          ),
          const Divider(height: 20),
          if (_createdSale != null) ...[
            Container(
              padding: const EdgeInsets.fromLTRB(10, 8, 10, 9),
              decoration: BoxDecoration(
                color: AppColors.successSoft,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xFFB8E4CC)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(
                        Icons.check_circle_outline_rounded,
                        size: 16,
                        color: AppColors.success,
                      ),
                      const SizedBox(width: 5),
                      Expanded(
                        child: Text(
                          '销售单 #${financeNumberText(_createdSale!['number'])} 已创建',
                          style: const TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700,
                            color: AppColors.success,
                          ),
                        ),
                      ),
                      Text(
                        formatMoney(_createdTotal),
                        style: AppText.number.copyWith(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 7),
                  Row(
                    children: [
                      OutlinedButton(
                        onPressed: _paying ? null : _abandonSale,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 30),
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          foregroundColor: AppColors.danger,
                        ),
                        child: const Text(
                          '取消本单',
                          style: TextStyle(fontSize: 10.5),
                        ),
                      ),
                      const SizedBox(width: 6),
                      OutlinedButton(
                        onPressed: _paying ? null : _completeWithoutPay,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 30),
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                        ),
                        child: const Text(
                          '完成',
                          style: TextStyle(fontSize: 10.5),
                        ),
                      ),
                      const Spacer(),
                      FilledButton.icon(
                        onPressed: _paying || _paymentModeId.isEmpty
                            ? null
                            : _pay,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 32),
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                        ),
                        icon: _paying
                            ? const SizedBox(
                                width: 12,
                                height: 12,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.payments_outlined, size: 15),
                        label: Text(
                          _paying ? '收款中…' : '立即收款',
                          style: const TextStyle(fontSize: 10.5),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
          ],
          Row(
            children: [
              const Text(
                '合计',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
              ),
              const Spacer(),
              Text(
                formatMoney(_total),
                style: AppText.number.copyWith(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: AppColors.brand,
                ),
              ),
            ],
          ),
          if (warning != null) ...[
            const SizedBox(height: 5),
            Text(
              warning,
              style: const TextStyle(fontSize: 10, color: AppColors.danger),
            ),
          ],
          const SizedBox(height: 8),
          FilledButton.icon(
            onPressed: _checkingOut || _cart.isEmpty || _hasStockIssue
                ? null
                : _checkout,
            style: FilledButton.styleFrom(minimumSize: const Size(0, 42)),
            icon: _checkingOut
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.point_of_sale_outlined, size: 18),
            label: Text(_checkingOut ? '结账中…' : '结账'),
          ),
        ],
      ),
    );
  }

  Widget _cartRow(_CartLine line) {
    return Container(
      padding: const EdgeInsets.fromLTRB(8, 7, 6, 7),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(7),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  line.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 11),
                ),
              ),
              Text(
                formatMoney(line.price),
                style: AppText.number.copyWith(
                  fontSize: 10,
                  color: AppColors.muted,
                ),
              ),
              IconButton(
                onPressed: () => _change(line.productId, -line.quantity),
                visualDensity: VisualDensity.compact,
                iconSize: 15,
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints(minWidth: 22, minHeight: 22),
                icon: const Icon(
                  Icons.delete_outline_rounded,
                  color: AppColors.danger,
                ),
              ),
            ],
          ),
          const SizedBox(height: 3),
          Row(
            children: [
              _qtyButton(
                Icons.remove_rounded,
                () => _change(line.productId, -1),
              ),
              SizedBox(
                width: 34,
                child: Text(
                  formatQty(line.quantity),
                  textAlign: TextAlign.center,
                  style: AppText.number.copyWith(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              _qtyButton(
                Icons.add_rounded,
                line.quantity < line.available
                    ? () => _change(line.productId, 1)
                    : null,
              ),
              const SizedBox(width: 6),
              Text(
                '可用 ${formatQty(line.available)}',
                style: TextStyle(
                  fontSize: 9,
                  color: line.quantity > line.available
                      ? AppColors.danger
                      : AppColors.faint,
                ),
              ),
              const Spacer(),
              Text(
                formatMoney(line.price * line.quantity),
                style: AppText.number.copyWith(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _qtyButton(IconData icon, VoidCallback? onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(5),
      child: Container(
        width: 22,
        height: 20,
        decoration: BoxDecoration(
          color: onTap == null ? AppColors.surfaceAlt : AppColors.surface,
          borderRadius: BorderRadius.circular(5),
          border: Border.all(color: AppColors.border),
        ),
        child: Icon(
          icon,
          size: 13,
          color: onTap == null ? AppColors.border : AppColors.muted,
        ),
      ),
    );
  }

  Widget _labeledDropdown({
    required String label,
    required String value,
    required List<(String, String)> items,
    required ValueChanged<String> onChanged,
  }) {
    final effective = items.any((item) => item.$1 == value) ? value : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 10, color: AppColors.muted),
        ),
        const SizedBox(height: 3),
        Container(
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: AppColors.border),
          ),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              value: effective,
              isExpanded: true,
              style: const TextStyle(fontSize: 11.5, color: AppColors.ink),
              hint: const Text(
                '请选择',
                style: TextStyle(fontSize: 11, color: AppColors.faint),
              ),
              items: [
                for (final item in items)
                  DropdownMenuItem(
                    value: item.$1,
                    child: Text(
                      item.$2,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
              ],
              onChanged: (next) {
                if (next != null) onChanged(next);
              },
            ),
          ),
        ),
      ],
    );
  }
}

class _CartLine {
  _CartLine({
    required this.productId,
    required this.name,
    required this.price,
    required this.available,
  }) : qty = TextEditingController(text: '1');

  final String productId;
  final String name;
  final double price;
  double available;
  final TextEditingController qty;

  double get quantity => double.tryParse(qty.text) ?? 0;
}

class SalesPosTransactionsView extends StatefulWidget {
  const SalesPosTransactionsView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesPosTransactionsView> createState() =>
      _SalesPosTransactionsViewState();
}

class _SalesPosTransactionsViewState extends State<SalesPosTransactionsView> {
  List<Map<String, dynamic>> _rows = const [];
  int _page = 1;
  int _size = 10;
  int _count = 0;
  bool _loading = true;
  String? _error;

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
      final json = await widget.controller.api.getJson(
        'payment/list',
        query: {'page': '$_page', 'items': '$_size'},
      );
      if (!mounted) return;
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
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  int get _todayCount {
    final today = DateTime.now();
    return _rows.where((row) {
      final date = DateTime.tryParse(financeText(row['date'], fallback: ''))
          ?.toLocal();
      return date != null &&
          date.year == today.year &&
          date.month == today.month &&
          date.day == today.day;
    }).length;
  }

  double get _todayAmount {
    final today = DateTime.now();
    return _rows.fold(0, (sum, row) {
      final date = DateTime.tryParse(financeText(row['date'], fallback: ''))
          ?.toLocal();
      if (date == null ||
          date.year != today.year ||
          date.month != today.month ||
          date.day != today.day) {
        return sum;
      }
      return sum + financeNum(row['amount']);
    });
  }

  int get _cashCount => _rows.where((row) {
    final mode = financeMap(row['paymentMode']);
    return financeText(mode['name'], fallback: '').contains('现金');
  }).length;

  @override
  Widget build(BuildContext context) {
    final totalPages = _count <= 0 ? 1 : (_count / _size).ceil();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '前台收银流水',
          subtitle: 'POS 收款记录，与销售单、发票收款同源',
          count: _count,
        ),
        const SizedBox(height: 10),
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '今日笔数',
              value: '$_todayCount',
              hint: '本页内今日收款笔数',
              tone: FinanceTone.brand,
              icon: Icons.receipt_long_outlined,
            ),
            FinanceMetricSpec(
              label: '今日收款',
              value: formatMoney(_todayAmount),
              hint: '本页内今日收款金额',
              tone: FinanceTone.ok,
              icon: Icons.payments_outlined,
            ),
            FinanceMetricSpec(
              label: '现金笔数（本页）',
              value: '$_cashCount',
              hint: '收款方式含“现金”',
              tone: FinanceTone.neutral,
              icon: Icons.account_balance_wallet_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
                  child: Row(
                    children: [
                      const Text(
                        '收款流水',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        '共 $_count 笔',
                        style: const TextStyle(
                          fontSize: 10,
                          color: AppColors.faint,
                        ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                const FinanceTableHeader(
                  cells: ['单号', '收款时间', '收款方式', '客户', '金额'],
                  flex: [1, 2, 2, 2, 1],
                ),
                const Divider(height: 1),
                Expanded(child: _body()),
                const Divider(height: 1),
                FinancePager(
                  page: _page,
                  totalPages: totalPages,
                  size: _size,
                  onPrev: _page > 1
                      ? () {
                          setState(() => _page--);
                          _load();
                        }
                      : null,
                  onNext: _page < totalPages
                      ? () {
                          setState(() => _page++);
                          _load();
                        }
                      : null,
                  onSize: (size) {
                    setState(() {
                      _size = size;
                      _page = 1;
                    });
                    _load();
                  },
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _body() {
    if (_loading && _rows.isEmpty) {
      return const FinanceEmpty(title: '正在加载收银流水', loading: true);
    }
    if (_error != null) {
      return FinanceEmpty(
        title: '收银流水加载失败',
        description: _error!,
        icon: Icons.cloud_off_outlined,
      );
    }
    if (_rows.isEmpty) {
      return const FinanceEmpty(
        title: '暂无收银记录',
        description: '在收银台完成一笔收款后会出现在这里',
      );
    }
    return Scrollbar(
      child: ListView.builder(
        itemExtent: 48,
        itemCount: _rows.length,
        itemBuilder: (context, index) {
          final row = _rows[index];
          final client = financeMap(row['client']);
          final mode = financeMap(row['paymentMode']);
          return Container(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AppColors.borderSoft)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    '#${financeNumberText(row['number'])}',
                    style: AppText.mono.copyWith(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                Expanded(
                  flex: 2,
                  child: Text(
                    financeDateTime(row['date']),
                    style: AppText.number.copyWith(
                      fontSize: 10.5,
                      color: AppColors.muted,
                    ),
                  ),
                ),
                Expanded(
                  flex: 2,
                  child: Text(
                    financeText(mode['name'], fallback: '—'),
                    style: const TextStyle(fontSize: 10.5),
                  ),
                ),
                Expanded(
                  flex: 2,
                  child: Text(
                    financeText(client['name'], fallback: '散客'),
                    style: const TextStyle(
                      fontSize: 10.5,
                      color: AppColors.muted,
                    ),
                  ),
                ),
                Expanded(
                  child: Text(
                    formatMoney(financeNum(row['amount'])),
                    style: AppText.number.copyWith(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
