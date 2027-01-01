import 'package:flutter_test/flutter_test.dart';

import 'package:lgct_erp_native/sales_view.dart';

void main() {
  group('csvCell（P2-10 CSV 公式注入中和）', () {
    test('DDE 载荷前置单引号', () {
      expect(csvCell("=cmd|'/c calc'!A1"), "'=cmd|'/c calc'!A1");
    });

    test('+ - @ 与制表符开头同样中和', () {
      expect(csvCell('+8613800138000'), "'+8613800138000");
      expect(csvCell('-汇总'), "'-汇总");
      expect(csvCell('@备注'), "'@备注");
      expect(csvCell('\t=cmd'), "'\t=cmd");
    });

    test('普通文本不改动', () {
      expect(csvCell('普通客户'), '普通客户');
      expect(csvCell(''), '');
    });

    test('含逗号或引号时整体加引号并转义', () {
      expect(csvCell('a,b'), '"a,b"');
      expect(csvCell('say "hi"'), '"say ""hi"""');
      expect(csvCell('a"b,c'), '"a""b,c"');
    });

    test('换行随引号一并包裹', () {
      expect(csvCell('a\nb'), '"a\nb"');
    });
  });
}
