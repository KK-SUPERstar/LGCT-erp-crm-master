import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

/// SQLite 离线草稿库：
/// 销售单/采购单填写中或提交失败时先落本地，联网后再手动/自动同步
class DraftDb {
  static Database? _db;

  static Future<Database> get db async {
    if (_db != null) return _db!;
    final dir = await getDatabasesPath();
    _db = await openDatabase(
      p.join(dir, 'erp_drafts.db'),
      version: 1,
      onCreate: (db, _) async {
        await db.execute('''
          CREATE TABLE drafts(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            payload TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'draft',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          )
        ''');
      },
    );
    return _db!;
  }

  /// 保存草稿（type=type 同类型保留最新一条，覆盖旧草稿）
  static Future<int> saveDraft(String type, Map<String, dynamic> payload) async {
    final d = await db;
    final now = DateTime.now().millisecondsSinceEpoch;
    final json = jsonEncode(payload);
    final existing = await d.query('drafts',
        where: 'type = ?', whereArgs: [type], limit: 1);
    if (existing.isNotEmpty) {
      final id = existing.first['id'] as int;
      await d.update(
        'drafts',
        {'payload': json, 'status': 'draft', 'updated_at': now},
        where: 'id = ?',
        whereArgs: [id],
      );
      return id;
    }
    return d.insert('drafts', {
      'type': type,
      'payload': json,
      'status': 'draft',
      'created_at': now,
      'updated_at': now,
    });
  }

  /// 读取某类型草稿（无则 null）
  static Future<Map<String, dynamic>?> getDraft(String type) async {
    final d = await db;
    final rows = await d.query('drafts', where: 'type = ?', whereArgs: [type], limit: 1);
    if (rows.isEmpty) return null;
    return jsonDecode(rows.first['payload'] as String) as Map<String, dynamic>;
  }

  /// 草稿是否存在
  static Future<bool> hasDraft(String type) async {
    final d = await db;
    final rows = await d.query('drafts', where: 'type = ?', whereArgs: [type], limit: 1);
    return rows.isNotEmpty;
  }

  /// 清除草稿（提交成功后调用）
  static Future<void> clearDraft(String type) async {
    final d = await db;
    await d.delete('drafts', where: 'type = ?', whereArgs: [type]);
  }

  /// 所有草稿概览（供设置页查看/清理）
  static Future<List<Map<String, dynamic>>> listDrafts() async {
    final d = await db;
    return d.query('drafts', orderBy: 'updated_at DESC');
  }
}
