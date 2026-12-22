import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'sales_crm_views.dart';
import 'sales_delivery_view.dart';
import 'sales_pos_view.dart';
import 'sales_quote_view.dart';
import 'sales_returns_view.dart';
import 'sales_view.dart';
import 'theme.dart';

enum _SalesSection {
  orders,
  returns,
  delivery,
  pos,
  posTransactions,
  customers,
  opportunities,
  quotes,
}

class SalesHubView extends StatefulWidget {
  const SalesHubView({super.key, required this.controller});

  final AppController controller;

  @override
  State<SalesHubView> createState() => _SalesHubViewState();
}

class _SalesHubViewState extends State<SalesHubView> {
  _SalesSection _section = _SalesSection.orders;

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
      _SalesSection.orders => SalesView(controller: widget.controller),
      _SalesSection.returns => SalesReturnsView(controller: widget.controller),
      _SalesSection.delivery => SalesDeliveryView(
        controller: widget.controller,
      ),
      _SalesSection.pos => SalesPosView(controller: widget.controller),
      _SalesSection.posTransactions => SalesPosTransactionsView(
        controller: widget.controller,
      ),
      _SalesSection.customers => SalesCustomerView(
        controller: widget.controller,
      ),
      _SalesSection.opportunities => SalesOpportunityBoardView(
        controller: widget.controller,
      ),
      _SalesSection.quotes => SalesQuoteView(controller: widget.controller),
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
                      Icons.storefront_outlined,
                      size: 18,
                      color: AppColors.brand,
                    ),
                    SizedBox(width: 7),
                    Text(
                      '销售中心',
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
                  '单据 · 出库 · 收银 · 客户',
                  style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                ),
              ),
              _navGroup('销售业务'),
              _navItem(
                _SalesSection.orders,
                Icons.receipt_long_outlined,
                '销售单',
              ),
              _navItem(
                _SalesSection.returns,
                Icons.assignment_return_outlined,
                '销售退货单',
              ),
              _navItem(
                _SalesSection.delivery,
                Icons.local_shipping_outlined,
                '销售出库',
              ),
              _navGroup('零售收银'),
              _navItem(
                _SalesSection.pos,
                Icons.point_of_sale_outlined,
                '前台收银',
              ),
              _navItem(
                _SalesSection.posTransactions,
                Icons.payments_outlined,
                '收银流水',
              ),
              _navGroup('客户增长'),
              _navItem(
                _SalesSection.customers,
                Icons.people_alt_outlined,
                '客户管理',
              ),
              _navItem(
                _SalesSection.opportunities,
                Icons.view_kanban_outlined,
                '商机看板',
              ),
              _navItem(
                _SalesSection.quotes,
                Icons.request_quote_outlined,
                '客户报价',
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

  Widget _navItem(_SalesSection section, IconData icon, String label) {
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
