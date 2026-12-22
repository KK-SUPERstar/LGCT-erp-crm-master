import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'inventory_sheet_view.dart';
import 'inventory_view.dart';
import 'purchase_view.dart';
import 'sales_delivery_view.dart';
import 'theme.dart';

enum _WarehouseSection { inventory, sheet, purchaseInbound, saleOutbound }

class WarehouseHubView extends StatefulWidget {
  const WarehouseHubView({super.key, required this.controller});

  final AppController controller;

  @override
  State<WarehouseHubView> createState() => _WarehouseHubViewState();
}

class _WarehouseHubViewState extends State<WarehouseHubView> {
  _WarehouseSection _section = _WarehouseSection.inventory;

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
      _WarehouseSection.inventory => InventoryView(
        controller: widget.controller,
      ),
      _WarehouseSection.sheet => InventorySheetView(
        controller: widget.controller,
      ),
      _WarehouseSection.purchaseInbound => PurchaseView(
        controller: widget.controller,
        title: '采购入库单',
        subtitle: '采购下单、审核、收货入库，库存与应付同步更新',
      ),
      _WarehouseSection.saleOutbound => SalesDeliveryView(
        controller: widget.controller,
        title: '销售出库单',
        subtitle: '财务审核通过后核对库存并确认发货，不重复扣减',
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
                      Icons.warehouse_outlined,
                      size: 18,
                      color: AppColors.brand,
                    ),
                    SizedBox(width: 7),
                    Text(
                      '仓库中心',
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
                  '库存 · 盘点 · 入库 · 出库',
                  style: TextStyle(fontSize: 9.5, color: AppColors.faint),
                ),
              ),
              _navGroup('库存作业'),
              _navItem(
                _WarehouseSection.inventory,
                Icons.inventory_2_outlined,
                '库存管理',
              ),
              _navItem(
                _WarehouseSection.sheet,
                Icons.fact_check_outlined,
                '库存盘点',
              ),
              _navGroup('出入库单据'),
              _navItem(
                _WarehouseSection.purchaseInbound,
                Icons.south_west_rounded,
                '采购入库单',
              ),
              _navItem(
                _WarehouseSection.saleOutbound,
                Icons.north_east_rounded,
                '销售出库单',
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

  Widget _navItem(_WarehouseSection section, IconData icon, String label) {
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
