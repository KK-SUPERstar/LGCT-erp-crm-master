import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'product_view.dart';
import 'purchase_analytics_views.dart';
import 'purchase_create_dialog.dart';
import 'purchase_returns_view.dart';
import 'purchase_supplier_view.dart';
import 'purchase_view.dart';
import 'theme.dart';

enum _PurchaseSection {
  orders,
  create,
  returns,
  suppliers,
  products,
  replenish,
  stats,
  detail,
}

class PurchaseHubView extends StatefulWidget {
  const PurchaseHubView({super.key, required this.controller});

  final AppController controller;

  @override
  State<PurchaseHubView> createState() => _PurchaseHubViewState();
}

class _PurchaseHubViewState extends State<PurchaseHubView> {
  _PurchaseSection _section = _PurchaseSection.orders;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(width: 176, child: _sectionNav()),
        const SizedBox(width: 10),
        Expanded(child: _body()),
      ],
    );
  }

  Widget _body() {
    return switch (_section) {
      _PurchaseSection.orders => PurchaseView(
        controller: widget.controller,
        title: '采购单',
      ),
      _PurchaseSection.create => _PurchaseCreateLanding(
        controller: widget.controller,
        onDone: () => setState(() => _section = _PurchaseSection.orders),
      ),
      _PurchaseSection.returns => PurchaseReturnsView(
        controller: widget.controller,
      ),
      _PurchaseSection.suppliers => PurchaseSupplierView(
        controller: widget.controller,
      ),
      _PurchaseSection.products => ProductView(
        controller: widget.controller,
        title: '产品管理',
      ),
      _PurchaseSection.replenish => PurchaseReplenishView(
        controller: widget.controller,
      ),
      _PurchaseSection.stats => PurchaseStatsView(
        controller: widget.controller,
      ),
      _PurchaseSection.detail => PurchaseDetailView(
        controller: widget.controller,
      ),
    };
  }

  Widget _sectionNav() {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.border),
      ),
      padding: const EdgeInsets.fromLTRB(9, 11, 9, 8),
      child: Scrollbar(
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(7, 2, 7, 2),
                child: Row(
                  children: [
                    Icon(
                      Icons.shopping_bag_outlined,
                      size: 18,
                      color: AppColors.brand,
                    ),
                    SizedBox(width: 7),
                    Text(
                      '采购中心',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink,
                        letterSpacing: -0.2,
                      ),
                    ),
                  ],
                ),
              ),
              const Padding(
                padding: EdgeInsets.fromLTRB(7, 2, 7, 9),
                child: Text(
                  '单据 · 供应商 · 补货 · 报表',
                  style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                ),
              ),
              _navGroup('采购执行'),
              _navItem(
                _PurchaseSection.orders,
                Icons.receipt_long_outlined,
                '采购单',
              ),
              _navItem(
                _PurchaseSection.create,
                Icons.add_shopping_cart_rounded,
                '新增采购入库单',
              ),
              _navItem(
                _PurchaseSection.returns,
                Icons.assignment_return_outlined,
                '采购退货',
              ),
              _navGroup('供应商与商品'),
              _navItem(
                _PurchaseSection.suppliers,
                Icons.storefront_outlined,
                '供应商管理',
              ),
              _navItem(
                _PurchaseSection.products,
                Icons.sell_outlined,
                '产品管理',
              ),
              _navGroup('计划与报表'),
              _navItem(
                _PurchaseSection.replenish,
                Icons.auto_graph_rounded,
                '智能补货',
              ),
              _navItem(
                _PurchaseSection.stats,
                Icons.analytics_outlined,
                '采购统计',
              ),
              _navItem(
                _PurchaseSection.detail,
                Icons.manage_search_rounded,
                '采购明细查询',
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _navGroup(String label) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(7, 9, 7, 5),
      child: Text(
        label,
        style: const TextStyle(
          fontSize: 9.5,
          color: AppColors.faint,
          fontWeight: FontWeight.w600,
          letterSpacing: 0.3,
        ),
      ),
    );
  }

  Widget _navItem(_PurchaseSection section, IconData icon, String label) {
    final selected = _section == section;
    return Padding(
      padding: const EdgeInsets.only(bottom: 2),
      child: Material(
        color: selected ? AppColors.brandSoft : Colors.transparent,
        borderRadius: BorderRadius.circular(7),
        child: InkWell(
          borderRadius: BorderRadius.circular(7),
          onTap: () {
            if (_section == section) return;
            setState(() => _section = section);
          },
          child: Container(
            height: 35,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(7),
              border: Border(
                left: BorderSide(
                  color: selected ? AppColors.brand : Colors.transparent,
                  width: 3,
                ),
              ),
            ),
            child: Row(
              children: [
                Icon(
                  icon,
                  size: 15,
                  color: selected ? AppColors.brand : AppColors.muted,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11.5,
                      color: selected ? AppColors.brand : AppColors.ink2,
                      fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PurchaseCreateLanding extends StatefulWidget {
  const _PurchaseCreateLanding({required this.controller, required this.onDone});

  final AppController controller;
  final VoidCallback onDone;

  @override
  State<_PurchaseCreateLanding> createState() => _PurchaseCreateLandingState();
}

class _PurchaseCreateLandingState extends State<_PurchaseCreateLanding> {
  bool _opened = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _open());
  }

  Future<void> _open() async {
    if (_opened) return;
    _opened = true;
    final result = await showPurchaseCreateDialog(
      context,
      controller: widget.controller,
    );
    if (!mounted) return;
    if (result != null && result.ok) {
      widget.onDone();
    } else {
      _opened = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceModuleHeader(
          title: '新增采购入库单',
          subtitle: '选择供应商、扫码或搜索商品，审核后收货入库',
          actions: [
            FilledButton.icon(
              onPressed: _open,
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('打开采购单表单'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 64,
                    height: 64,
                    decoration: BoxDecoration(
                      color: AppColors.brandSoft,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: const Icon(
                      Icons.post_add_rounded,
                      size: 30,
                      color: AppColors.brand,
                    ),
                  ),
                  const SizedBox(height: 14),
                  const Text(
                    '采购入库单已准备就绪',
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                    ),
                  ),
                  const SizedBox(height: 6),
                  const Text(
                    '表单应在进入本页时自动打开；如已关闭，可点击下方按钮重新打开。',
                    style: TextStyle(fontSize: 11, color: AppColors.muted),
                  ),
                  const SizedBox(height: 14),
                  FilledButton.icon(
                    onPressed: _open,
                    icon: const Icon(Icons.add_rounded, size: 17),
                    label: const Text('新建采购入库单'),
                  ),
                  const SizedBox(height: 20),
                  const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _StepHint(index: '1', text: '选供应商'),
                      _StepArrow(),
                      _StepHint(index: '2', text: '扫码加商品'),
                      _StepArrow(),
                      _StepHint(index: '3', text: '提交待审核'),
                      _StepArrow(),
                      _StepHint(index: '4', text: '收货入库'),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _StepHint extends StatelessWidget {
  const _StepHint({required this.index, required this.text});

  final String index;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 18,
          height: 18,
          alignment: Alignment.center,
          decoration: const BoxDecoration(
            color: AppColors.brandSoft,
            shape: BoxShape.circle,
          ),
          child: Text(
            index,
            style: const TextStyle(fontSize: 9, color: AppColors.brand, fontWeight: FontWeight.w700),
          ),
        ),
        const SizedBox(width: 4),
        Text(text, style: const TextStyle(fontSize: 9.5, color: AppColors.muted)),
      ],
    );
  }
}

class _StepArrow extends StatelessWidget {
  const _StepArrow();

  @override
  Widget build(BuildContext context) {
    return const Padding(
      padding: EdgeInsets.symmetric(horizontal: 6),
      child: Icon(Icons.arrow_forward_rounded, size: 11, color: AppColors.faint),
    );
  }
}
