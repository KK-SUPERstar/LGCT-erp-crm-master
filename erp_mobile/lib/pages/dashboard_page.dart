import 'dart:math';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api_client.dart';
import '../core/app_state.dart';
import '../models/models.dart';
import '../widgets/common.dart';

/// 首页：销售数据概览（仿设计稿）
/// 顶部橙色头部 + 近7天销售走势（本周/上周双柱）+ 销售明细 + 销售排行（本月）+ 热销商品对比（本周）
class DashboardPage extends StatefulWidget {
  const DashboardPage({super.key});

  @override
  State<DashboardPage> createState() => _DashboardPageState();
}

class _DashboardPageState extends State<DashboardPage> {
  static const _orange = Color(0xFFFF5B3C);
  static const _bg = Color(0xFFF6F7FB);
  static const _main = Color(0xFF151823);
  static const _sub = Color(0xFF7A819B);
  static const _light = Color(0xFFA8AEC4);
  static const _divider = Color(0xFFEFF1F7);
  static const _green = Color(0xFF12C48B);
  static const _greenBg = Color(0xFFE4F8F0);
  static const _purple = Color(0xFF7C5CFF);
  static const _purpleBg = Color(0xFFF1EDFF);
  static const _blue = Color(0xFF2B8BFF);
  static const _blueBg = Color(0xFFE8F2FF);

  bool _loading = true;
  String? _error;

  // 走势：本周/上周 每天销售额
  List<num> _week = List.filled(7, 0);
  List<num> _prev = List.filled(7, 0);
  List<String> _dayLabels = List.filled(7, '');
  num _weekTotal = 0;
  num _prevTotal = 0;
  double _trendPct = 0;

  // 销售明细
  int _todayCount = 0;
  List<Sale> _recent = [];

  // 排行与对比
  List<Map<String, dynamic>> _monthTop = []; // 本月商品排行（byProduct）
  List<Map<String, dynamic>> _weekTop = []; // 本周热销对比（byProduct）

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
      final now = DateTime.now();
      final today = DateTime(now.year, now.month, now.day);
      final monday = today.subtract(Duration(days: now.weekday - 1));
      final lastMonday = monday.subtract(const Duration(days: 7));
      final nextMonday = monday.add(const Duration(days: 7));
      final monthStart = DateTime(now.year, now.month, 1);

      // 1) 一次请求取「上周一 ~ 下周一」按天聚合（byDay），得到本周 + 上周每日销售额。
      // 注意：不能再用 from=某天 逐日请求——该接口语义是"从该时刻至今累计"，
      // 会把累计值当成当日值，导致柱子呈虚假台阶、周累计虚高数倍。
      final rangeData = await ApiClient.get('sale/analytics', query: {
        'from': lastMonday.toIso8601String(),
        'to': nextMonday.toIso8601String(),
      });
      final dayMap = _byDayMap(rangeData['result']);

      final labels = <String>[];
      final week = <num>[];
      final prev = <num>[];
      for (var i = 0; i < 7; i++) {
        labels.add('周${'一二三四五六日'[i]}');
        week.add(dayMap[_dayKey(monday.add(Duration(days: i)))]?['amount'] ?? 0);
        prev.add(dayMap[_dayKey(lastMonday.add(Duration(days: i)))]?['amount'] ?? 0);
      }
      // 今日销售笔数：直接取同一次请求的按天数据，无需额外接口
      var todayCount = (dayMap[_dayKey(today)]?['count'] ?? 0).toInt();

      // 旧版后端（无 byDay）兜底：逐日查 from/to 区间；今日笔数单独查
      if (dayMap.isEmpty) {
        for (var i = 0; i < 7; i++) {
          week[i] = await _dailyAmount(monday.add(Duration(days: i)));
          prev[i] = await _dailyAmount(lastMonday.add(Duration(days: i)));
        }
        todayCount = await _fetchTodayCount(today);
      }

      // 2) 最近销售单（销售明细列表）
      final saleData = await ApiClient.get('sale/list', query: {'page': 1, 'items': 10, 'sortBy': 'number', 'sortValue': 'desc'});
      final recent = ((saleData['result'] is List ? saleData['result'] as List : const [])
              .whereType<Map<String, dynamic>>()
              .map(Sale.fromJson)
              .toList());

      // 3) 本月商品排行（byProduct Top4）
      final monthData = await ApiClient.get('sale/analytics', query: {'from': monthStart.toIso8601String()});
      final monthResult = monthData['result'];
      final monthTop = monthResult is Map && monthResult['byProduct'] is List
          ? (monthResult['byProduct'] as List).whereType<Map<String, dynamic>>().toList()
          : <Map<String, dynamic>>[];

      // 4) 本周热销对比（from=周一起点，byProduct Top3）
      final weekData = await ApiClient.get('sale/analytics', query: {'from': monday.toIso8601String()});
      final weekResult = weekData['result'];
      final weekTop = weekResult is Map && weekResult['byProduct'] is List
          ? (weekResult['byProduct'] as List).whereType<Map<String, dynamic>>().toList()
          : <Map<String, dynamic>>[];

      if (!mounted) return;
      setState(() {
        _week = week;
        _prev = prev;
        _dayLabels = labels;
        _weekTotal = week.fold(0, (a, b) => a + b);
        _prevTotal = prev.fold(0, (a, b) => a + b);
        _trendPct = _prevTotal == 0 ? 0 : (_weekTotal - _prevTotal) / _prevTotal * 100;
        _todayCount = todayCount;
        _recent = recent;
        _monthTop = monthTop.take(4).toList();
        _weekTop = weekTop.take(3).toList();
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = '加载失败，请稍后重试';
        _loading = false;
      });
    }
  }

  /// 解析 analytics 返回的 byDay：[{ date: 'yyyy-MM-dd', amount, count }]
  static Map<String, Map<String, num>> _byDayMap(dynamic result) {
    final out = <String, Map<String, num>>{};
    if (result is! Map) return out;
    final raw = result['byDay'];
    if (raw is! List) return out;
    for (final e in raw.whereType<Map>()) {
      final d = e['date']?.toString() ?? '';
      if (d.isEmpty) continue;
      out[d] = {'amount': _num(e['amount']), 'count': _num(e['count'])};
    }
    return out;
  }

  /// 本地日期 → 'yyyy-MM-dd'（与服务端 byDay 的日期键对齐）
  static String _dayKey(DateTime d) {
    String two(int n) => n.toString().padLeft(2, '0');
    return '${d.year}-${two(d.month)}-${two(d.day)}';
  }

  /// 某一天（本地零点 ~ 次日零点）销售额：旧版后端兜底用
  Future<num> _dailyAmount(DateTime day) async {
    final data = await ApiClient.get('sale/analytics', query: {
      'from': DateTime(day.year, day.month, day.day).toIso8601String(),
      'to': DateTime(day.year, day.month, day.day + 1).toIso8601String(),
    });
    final result = data['result'];
    if (result is Map && result['overview'] is Map) {
      final o = result['overview'] as Map;
      return o['totalAmount'] is num ? o['totalAmount'] as num : 0;
    }
    return 0;
  }

  /// 今日销售笔数：旧版后端兜底用（from=今天零点，累计即今日）
  Future<int> _fetchTodayCount(DateTime today) async {
    final data = await ApiClient.get('sale/analytics', query: {'from': today.toIso8601String()});
    final result = data['result'];
    if (result is Map && result['overview'] is Map) {
      final o = result['overview'] as Map;
      if (o['saleCount'] is num) return (o['saleCount'] as num).toInt();
    }
    return 0;
  }

  static num _num(dynamic v) => v is num ? v : num.tryParse(v?.toString() ?? '') ?? 0;

  /// 金额千分位显示（去尾零）
  static String _money(num v) {
    final s = v.toStringAsFixed(2);
    final neg = s.startsWith('-');
    final body = neg ? s.substring(1) : s;
    final parts = body.split('.');
    var intPart = parts[0];
    final buf = StringBuffer();
    for (var i = 0; i < intPart.length; i++) {
      buf.write(intPart[i]);
      final remain = intPart.length - 1 - i;
      if (remain > 0 && remain % 3 == 0) buf.write(',');
    }
    var out = buf.toString();
    if (parts.length > 1 && parts[1] != '00') out += '.${parts[1]}';
    return '${neg ? '-' : ''}$out';
  }

  String _greeting(String name) {
    final h = DateTime.now().hour;
    final greet = h < 6 ? '凌晨好' : (h < 12 ? '上午好' : (h < 18 ? '下午好' : '晚上好'));
    return '$greet，$name';
  }

  @override
  Widget build(BuildContext context) {
    final user = context.watch<AppState>().user;
    final name = (user?.name ?? '').trim().isEmpty ? '销售伙伴' : user!.name.trim();
    return Scaffold(
      backgroundColor: _bg,
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            // 顶部橙色头部
            Container(
              decoration: const BoxDecoration(
                color: _orange,
                borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
              ),
              child: SafeArea(
                bottom: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(24, 14, 20, 18),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(_greeting(name), style: const TextStyle(fontSize: 12, color: Colors.white70)),
                            const SizedBox(height: 4),
                            const Text('销售数据概览',
                                style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold, color: Colors.white, letterSpacing: -0.5)),
                          ],
                        ),
                      ),
                      Container(
                        width: 38,
                        height: 38,
                        decoration: BoxDecoration(color: Colors.white.withValues(alpha: .18), shape: BoxShape.circle),
                        child: const Icon(Icons.notifications_none, color: Colors.white, size: 20),
                      ),
                      const SizedBox(width: 10),
                      CircleAvatar(
                        radius: 20,
                        backgroundColor: Colors.white,
                        child: Text(
                          name.characters.first,
                          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: _orange),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            if (_loading)
              const Padding(padding: EdgeInsets.all(60), child: Center(child: CircularProgressIndicator()))
            else if (_error != null)
              Padding(padding: const EdgeInsets.all(16), child: errorView(_error!, _load))
            else
              Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  children: [
                    _buildTrendCard(),
                    const SizedBox(height: 16),
                    _buildDetailCard(),
                    const SizedBox(height: 16),
                    _buildRankCard(),
                    const SizedBox(height: 16),
                    _buildCompareCard(),
                    const SizedBox(height: 8),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  // ---------- 卡片容器 ----------
  Widget _card({required Widget child}) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(24),
        boxShadow: [BoxShadow(color: const Color(0xFF151823).withValues(alpha: .07), blurRadius: 24, offset: const Offset(0, 8))],
      ),
      child: child,
    );
  }

  Widget _sectionTitle(String title, {String? trailing}) {
    return Row(
      children: [
        Container(width: 4, height: 16, decoration: BoxDecoration(color: _orange, borderRadius: BorderRadius.circular(2))),
        const SizedBox(width: 8),
        Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold, color: _main)),
        const Spacer(),
        if (trailing != null) Text(trailing, style: const TextStyle(fontSize: 12, color: _light)),
      ],
    );
  }

  // ---------- 1. 近 7 天销售走势 ----------
  Widget _buildTrendCard() {
    num maxV = _weekTotal;
    for (final v in _week) {
      maxV = max(maxV, v);
    }
    for (final v in _prev) {
      maxV = max(maxV, v);
    }
    maxV = max(maxV, 1);
    final positive = _trendPct >= 0;
    final trendText = _prevTotal == 0 ? '暂无对比' : '${positive ? '+' : ''}${_trendPct.toStringAsFixed(1)}%';

    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Text('近 7 天销售走势', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: _sub)),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(color: _greenBg, borderRadius: BorderRadius.circular(10)),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(positive ? Icons.trending_up : Icons.trending_down, size: 12, color: _green),
                    const SizedBox(width: 4),
                    Text(trendText, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: _green)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text('¥${_money(_weekTotal)}', style: const TextStyle(fontSize: 32, fontWeight: FontWeight.bold, color: _main, letterSpacing: -1)),
              const SizedBox(width: 8),
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Text('本周累计', style: const TextStyle(fontSize: 12, color: _light)),
              ),
            ],
          ),
          const SizedBox(height: 16),
          // 双柱图
          SizedBox(
            height: 120,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: List.generate(7, (i) {
                final w = _week[i] / maxV;
                final p = _prev[i] / maxV;
                return Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      SizedBox(
                        height: 100,
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Container(
                              width: 6,
                              height: max(4, (p * 100).toDouble()),
                              decoration: BoxDecoration(color: const Color(0xFFFFD4CB), borderRadius: BorderRadius.circular(3)),
                            ),
                            const SizedBox(width: 3),
                            Container(
                              width: 8,
                              height: max(4, (w * 100).toDouble()),
                              decoration: BoxDecoration(color: _orange, borderRadius: BorderRadius.circular(4)),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(_dayLabels[i], style: const TextStyle(fontSize: 10, color: _light)),
                    ],
                  ),
                );
              }),
            ),
          ),
          const SizedBox(height: 10),
          Container(height: 1, color: const Color(0xFFF1F3F9)),
          const SizedBox(height: 8),
          Row(
            children: [
              _dot(const Color(0xFFFFD4CB), '上周'),
              const SizedBox(width: 14),
              _dot(_orange, '本周'),
            ],
          ),
        ],
      ),
    );
  }

  Widget _dot(Color color, String label) {
    return Row(
      children: [
        Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
        const SizedBox(width: 4),
        Text(label, style: const TextStyle(fontSize: 12, color: _sub)),
      ],
    );
  }

  // ---------- 2. 销售明细（今天订单） ----------
  Widget _buildDetailCard() {
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _sectionTitle('销售明细', trailing: '今天 $_todayCount 笔'),
          const SizedBox(height: 14),
          if (_recent.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Center(child: Text('暂无销售单', style: TextStyle(fontSize: 13, color: _light))),
            )
          else
            ..._recent.take(4).toList().asMap().entries.map((e) {
              final s = e.value;
              final first = s.items.isNotEmpty ? s.items.first : null;
              final avatarChar = (first?.name ?? '商').characters.first;
              return Column(
                children: [
                  Row(
                    children: [
                      Container(
                        width: 52,
                        height: 52,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(color: const Color(0xFFFFF0EC), borderRadius: BorderRadius.circular(14)),
                        child: Text(avatarChar, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: _orange)),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Text('#${s.number}', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: _light)),
                                const Spacer(),
                                Text(fmtDateTime(s.date), style: const TextStyle(fontSize: 11, color: _light)),
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(first?.name ?? '（空）',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: _main)),
                            const SizedBox(height: 3),
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '${s.items.length} 项 · ${s.note.isEmpty ? '无备注' : s.note}',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 11, color: _sub),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Text('¥${_money(s.totalAmount)}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: _main)),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  if (e.key != 3 && e.key != _recent.length - 1)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      child: Container(height: 1, color: const Color(0xFFEFF1F7)),
                    ),
                ],
              );
            }),
        ],
      ),
    );
  }

  // ---------- 3. 销售排行（本月热销商品） ----------
  static const _rankColors = [_orange, _purple, _green, _blue];

  Widget _buildRankCard() {
    if (_monthTop.isEmpty) {
      return _card(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _sectionTitle('销售排行', trailing: '本月累计'),
            const SizedBox(height: 12),
            Center(child: Text('本月暂无销售数据', style: TextStyle(fontSize: 13, color: _light))),
          ],
        ),
      );
    }
    final maxAmount = _num(_monthTop.first['amount']).toDouble();
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _sectionTitle('销售排行', trailing: '本月累计'),
          const SizedBox(height: 14),
          ..._monthTop.asMap().entries.map((e) {
            final i = e.key;
            final p = e.value;
            final color = _rankColors[i % _rankColors.length];
            final name = p['name']?.toString() ?? '';
            final amount = _num(p['amount']);
            final qty = _num(p['quantity']).toInt();
            final ratio = maxAmount <= 0 ? 0.0 : (amount / maxAmount).clamp(0.0, 1.0);
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  Container(
                    width: 20,
                    height: 20,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: color.withValues(alpha: .12), borderRadius: BorderRadius.circular(10)),
                    child: Text('${i + 1}', style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: color)),
                  ),
                  const SizedBox(width: 10),
                  CircleAvatar(
                    radius: 17,
                    backgroundColor: color.withValues(alpha: .12),
                    child: Text(name.isEmpty ? '商' : name.characters.first,
                        style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: color)),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: _main)),
                            ),
                            Text('¥${_money(amount)}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: _main)),
                          ],
                        ),
                        const SizedBox(height: 6),
                        ClipRRect(
                          borderRadius: BorderRadius.circular(3),
                          child: LinearProgressIndicator(value: ratio, minHeight: 5, backgroundColor: const Color(0xFFEFF1F7), valueColor: AlwaysStoppedAnimation(color)),
                        ),
                        const SizedBox(height: 4),
                        Text('售出 $qty 件', style: const TextStyle(fontSize: 11, color: _light)),
                      ],
                    ),
                  ),
                ],
              ),
            );
          }),
        ],
      ),
    );
  }

  // ---------- 4. 热销商品对比（本周） ----------
  Widget _buildCompareCard() {
    if (_weekTop.isEmpty) {
      return _card(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _sectionTitle('热销商品对比'),
            const SizedBox(height: 12),
            Center(child: Text('本周暂无销售数据', style: TextStyle(fontSize: 13, color: _light))),
          ],
        ),
      );
    }
    final maxAmount = _num(_weekTop.first['amount']).toDouble();
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.local_fire_department, size: 14, color: _orange),
              const SizedBox(width: 4),
              const Text('热销商品对比', style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: _main)),
            ],
          ),
          const SizedBox(height: 12),
          ..._weekTop.map((p) {
            final name = p['name']?.toString() ?? '';
            final amount = _num(p['amount']);
            final qty = _num(p['quantity']).toInt();
            final ratio = maxAmount <= 0 ? 0.0 : (amount / maxAmount).clamp(0.0, 1.0);
            final color = _rankColors[_weekTop.indexOf(p) % _rankColors.length];
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: _main)),
                      ),
                      Text('¥${_money(amount)}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: _main)),
                    ],
                  ),
                  const SizedBox(height: 5),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(3),
                    child: LinearProgressIndicator(value: ratio, minHeight: 6, backgroundColor: const Color(0xFFF6F7FB), valueColor: AlwaysStoppedAnimation(color)),
                  ),
                  const SizedBox(height: 3),
                  Text('售出 $qty 件', style: const TextStyle(fontSize: 11, color: _light)),
                ],
              ),
            );
          }),
        ],
      ),
    );
  }
}
