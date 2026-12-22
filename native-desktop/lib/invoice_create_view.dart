import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import 'api_client.dart';
import 'app_controller.dart';
import 'finance_hub_common.dart';
import 'format.dart';
import 'models.dart';
import 'theme.dart';

/// 桌面端新建发票。
///
/// 发票原件的字节流由客户端直接 PUT 到 TOS，ERP 只负责签发 URL 和保存
/// `{key,name,size,type}` 元数据。这样可以避免大文件经过 Node 服务中转。
class InvoiceCreateView extends StatefulWidget {
  const InvoiceCreateView({
    super.key,
    required this.controller,
    required this.onDone,
  });

  final AppController controller;
  final VoidCallback onDone;

  @override
  State<InvoiceCreateView> createState() => _InvoiceCreateViewState();
}

class _InvoiceCreateViewState extends State<InvoiceCreateView> {
  static const _allowedExtensions = {
    'pdf',
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'bmp',
    'svg',
  };

  static const _mimeByExtension = {
    'pdf': 'application/pdf',
    'png': 'image/png',
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'gif': 'image/gif',
    'webp': 'image/webp',
    'bmp': 'image/bmp',
    'svg': 'image/svg+xml',
  };

  final TextEditingController _date = TextEditingController(
    text: DateFormat('yyyy-MM-dd').format(DateTime.now()),
  );
  final TextEditingController _expiredDate = TextEditingController();
  final TextEditingController _taxRate = TextEditingController(text: '0');
  final TextEditingController _discount = TextEditingController(text: '0');
  final TextEditingController _notes = TextEditingController();
  final List<_InvoiceLineDraft> _lines = [];

  String? _clientId;
  bool _uploading = false;
  bool _submitting = false;
  bool _previewing = false;
  String? _uploadingName;
  String? _formError;
  String? _fileError;
  _InvoiceAttachment? _attachment;

  @override
  void initState() {
    super.initState();
    _appendLine();
    _taxRate.addListener(_onTotalsChanged);
    _discount.addListener(_onTotalsChanged);
  }

  @override
  void dispose() {
    _taxRate.removeListener(_onTotalsChanged);
    _discount.removeListener(_onTotalsChanged);
    _date.dispose();
    _expiredDate.dispose();
    _taxRate.dispose();
    _discount.dispose();
    _notes.dispose();
    for (final line in _lines) {
      line.dispose();
    }
    super.dispose();
  }

  void _onTotalsChanged() {
    if (mounted) setState(() {});
  }

  double _number(TextEditingController controller) {
    return double.tryParse(controller.text.trim()) ?? 0;
  }

  double get _subtotal => _lines.fold<double>(
    0,
    (sum, line) => sum + _number(line.quantity) * _number(line.price),
  );

  double get _taxRateValue => _number(_taxRate);

  double get _discountValue => _number(_discount);

  double get _taxAmount => _subtotal * _taxRateValue / 100;

  double get _discountAmount => _subtotal * _discountValue / 100;

  double get _total => _subtotal + _taxAmount - _discountAmount;

  List<Client> get _clients => widget.controller.clients;

  bool get _canCreateInvoice =>
      widget.controller.hasModule('invoice') &&
      widget.controller.canAction('create');

  void _appendLine({
    String name = '',
    String quantity = '1',
    String price = '0',
  }) {
    final line = _InvoiceLineDraft(
      name: name,
      quantity: quantity,
      price: price,
    );
    line.addListener(_onTotalsChanged);
    _lines.add(line);
  }

  void _addLine() {
    setState(() {
      _appendLine();
    });
  }

  void _removeLine(int index) {
    if (_lines.length <= 1) return;
    final line = _lines.removeAt(index);
    line.removeListener(_onTotalsChanged);
    line.dispose();
    setState(() {});
  }

  Future<void> _pickDate(TextEditingController controller) async {
    final initial = _parseDay(controller.text) ?? DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (picked != null) {
      controller.text = DateFormat('yyyy-MM-dd').format(picked);
    }
  }

  DateTime? _parseDay(String value) {
    final text = value.trim();
    final match = RegExp(r'^(\d{4})-(\d{1,2})-(\d{1,2})$').firstMatch(text);
    if (match == null) return null;
    final year = int.parse(match.group(1)!);
    final month = int.parse(match.group(2)!);
    final day = int.parse(match.group(3)!);
    final parsed = DateTime(year, month, day);
    if (parsed.year != year || parsed.month != month || parsed.day != day) {
      return null;
    }
    return parsed;
  }

  String _isoDay(DateTime value) {
    return DateTime(
      value.year,
      value.month,
      value.day,
    ).toUtc().toIso8601String();
  }

  String? _validate() {
    if (_clientId == null || _clientId!.isEmpty) {
      return '请选择客户';
    }
    final date = _parseDay(_date.text);
    if (date == null) {
      return '开票日期格式应为 yyyy-MM-dd';
    }
    if (_expiredDate.text.trim().isNotEmpty &&
        _parseDay(_expiredDate.text) == null) {
      return '到期日期格式应为 yyyy-MM-dd';
    }
    if (_lines.isEmpty) {
      return '至少添加一条明细';
    }
    for (var index = 0; index < _lines.length; index++) {
      final line = _lines[index];
      if (line.name.text.trim().isEmpty) {
        return '第 ${index + 1} 条明细名称不能为空';
      }
      if (_number(line.quantity) < 0) {
        return '第 ${index + 1} 条明细数量不能为负';
      }
      if (_number(line.price) < 0) {
        return '第 ${index + 1} 条明细单价不能为负';
      }
    }
    if (_taxRateValue < 0) return '税率不能为负';
    if (_discountValue < 0) return '折扣不能为负';
    if (_discountValue > 100) return '折扣不能超过 100%';
    return null;
  }

  Future<void> _submit() async {
    if (_submitting) return;
    if (_uploading) {
      setState(() => _formError = '请等待发票文件上传完成后再提交');
      return;
    }
    final validation = _validate();
    if (validation != null) {
      setState(() => _formError = validation);
      return;
    }

    setState(() {
      _submitting = true;
      _formError = null;
    });

    final attachment = _attachment;
    final result = await widget.controller.createInvoice(
      clientId: _clientId!,
      items: _lines
          .map(
            (line) => {
              'itemName': line.name.text.trim(),
              'quantity': _number(line.quantity),
              'price': _number(line.price),
            },
          )
          .toList(),
      taxRate: _taxRateValue,
      discount: _discountValue,
      date: _isoDay(_parseDay(_date.text)!),
      expiredDate: _expiredDate.text.trim().isEmpty
          ? null
          : _isoDay(_parseDay(_expiredDate.text)!),
      files: attachment == null ? const [] : [attachment.toJson()],
    );

    if (!mounted) return;
    setState(() {
      _submitting = false;
      if (!result.ok) _formError = result.message;
    });
    if (result.ok) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(result.message)));
      widget.onDone();
    }
  }

  Future<void> _importFile() async {
    if (_uploading || _submitting) return;

    String? path;
    try {
      path = await _openInvoiceFileDialog();
    } catch (error) {
      if (!mounted) return;
      setState(() => _fileError = '打开文件选择器失败：$error');
      return;
    }
    if (path == null || path.isEmpty) return;

    final fileName = path.split(RegExp(r'[\\/]')).last;
    final extension = _extensionOf(fileName);
    if (!_allowedExtensions.contains(extension)) {
      setState(() => _fileError = '仅支持 PDF 或常见图片格式（PNG/JPG/WEBP/BMP/SVG）');
      return;
    }

    final file = File(path);
    int size;
    try {
      size = await file.length();
    } catch (error) {
      if (!mounted) return;
      setState(() => _fileError = '无法读取所选文件：$error');
      return;
    }
    if (size <= 0) {
      setState(() => _fileError = '所选文件为空，请重新选择');
      return;
    }

    setState(() {
      _uploading = true;
      _uploadingName = fileName;
      _fileError = null;
    });

    try {
      final key = _buildObjectKey(extension);
      final presign = await widget.controller.api.presignStorage(
        method: 'PUT',
        key: key,
      );
      if (presign.url.isEmpty ||
          presign.method.toUpperCase() != 'PUT' ||
          presign.key.isEmpty) {
        throw ApiException('预签名接口返回的内容不完整');
      }

      final bytes = await file.readAsBytes();
      await widget.controller.api.uploadToPresignedUrl(
        url: presign.url,
        bytes: bytes,
      );

      if (!mounted) return;
      setState(() {
        _attachment = _InvoiceAttachment(
          key: presign.key,
          name: fileName,
          size: size,
          type: _mimeByExtension[extension] ?? 'application/octet-stream',
        );
      });
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('发票原件上传成功')));
    } on ApiException catch (error) {
      if (mounted) {
        setState(() => _fileError = error.message);
      }
    } catch (error) {
      if (mounted) {
        setState(() => _fileError = '发票文件上传失败：$error');
      }
    } finally {
      if (mounted) {
        setState(() {
          _uploading = false;
          _uploadingName = null;
        });
      }
    }
  }

  Future<void> _previewAttachment() async {
    final attachment = _attachment;
    if (attachment == null || _uploading || _previewing) return;

    setState(() {
      _previewing = true;
      _fileError = null;
    });

    try {
      final presign = await widget.controller.api.presignStorage(
        method: 'GET',
        key: attachment.key,
      );
      if (presign.url.isEmpty) {
        throw ApiException('预签名接口未返回预览地址');
      }
      if (!mounted) return;
      setState(() => _previewing = false);
      await showDialog<void>(
        context: context,
        barrierColor: const Color(0x800B1B33),
        builder: (context) => _InvoicePreviewDialog(
          attachment: attachment,
          signedUrl: presign.url,
          expiresAt: presign.expiresAt,
          expiresIn: presign.expiresIn,
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        setState(() => _fileError = error.message);
      }
    } catch (error) {
      if (mounted) {
        setState(() => _fileError = '获取预览地址失败：$error');
      }
    } finally {
      if (mounted && _previewing) {
        setState(() => _previewing = false);
      }
    }
  }

  String _extensionOf(String fileName) {
    final dot = fileName.lastIndexOf('.');
    if (dot < 0 || dot == fileName.length - 1) return '';
    return fileName
        .substring(dot + 1)
        .toLowerCase()
        .replaceAll(RegExp(r'[^a-z0-9]'), '');
  }

  String _buildObjectKey(String extension) {
    final now = DateTime.now();
    final month = now.month.toString().padLeft(2, '0');
    return 'bill/${now.year}/$month/${_uuidV4()}.$extension';
  }

  String _uuidV4() {
    final random = Random.secure();
    final bytes = List<int>.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes
        .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
        .join();
    return '${hex.substring(0, 8)}-'
        '${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-'
        '${hex.substring(16, 20)}-'
        '${hex.substring(20)}';
  }

  Future<String?> _openInvoiceFileDialog() async {
    if (!Platform.isWindows) {
      throw ApiException('当前文件选择器仅支持 Windows 桌面端');
    }

    const script = r'''
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = '选择发票原件'
$dialog.Filter = '发票文件|*.pdf;*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg|PDF 文件|*.pdf|图片文件|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg|所有文件|*.*'
$dialog.FilterIndex = 1
$dialog.Multiselect = $false
$dialog.CheckFileExists = $true
$dialog.CheckPathExists = $true
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.Write($dialog.FileName)
}
''';

    final result = await Process.run(
      'powershell.exe',
      [
        '-NoProfile',
        '-STA',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        script,
      ],
      stdoutEncoding: utf8,
      stderrEncoding: utf8,
    );

    if (result.exitCode != 0) {
      final detail = result.stderr.toString().trim();
      throw ApiException(
        detail.isEmpty
            ? 'PowerShell 文件选择器退出码 ${result.exitCode}'
            : detail.length > 240
            ? detail.substring(0, 240)
            : detail,
      );
    }

    final path = result.stdout.toString().trim();
    return path.isEmpty ? null : path;
  }

  String _sizeLabel(int bytes) {
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) {
      return '${(bytes / 1024).toStringAsFixed(1)} KB';
    }
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  @override
  Widget build(BuildContext context) {
    final canCreate = _canCreateInvoice;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FinanceMetricStrip(
          metrics: [
            FinanceMetricSpec(
              label: '不含税小计',
              value: formatMoney(_subtotal),
              hint: '${_lines.length} 条明细',
              tone: FinanceTone.neutral,
              icon: Icons.receipt_long_outlined,
            ),
            FinanceMetricSpec(
              label: '税额',
              value: formatMoney(_taxAmount),
              hint: '税率 ${formatQty(_taxRateValue)}%',
              tone: FinanceTone.warn,
              icon: Icons.percent_rounded,
            ),
            FinanceMetricSpec(
              label: '应收合计',
              value: formatMoney(_total),
              hint: '折扣 ${formatQty(_discountValue)}%',
              tone: FinanceTone.brand,
              icon: Icons.payments_outlined,
            ),
          ],
        ),
        const SizedBox(height: 10),
        Expanded(
          child: FinancePane(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 11, 16, 9),
                  child: FinanceModuleHeader(
                    title: '新建发票',
                    subtitle: '填写客户与明细，发票原件直传 TOS 后随发票一并保存',
                    actions: [
                      TextButton.icon(
                        onPressed: _submitting ? null : widget.onDone,
                        icon: const Icon(Icons.arrow_back_rounded, size: 16),
                        label: const Text('返回台账'),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(16, 14, 16, 18),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (_formError != null) ...[
                          _ErrorBanner(
                            message: _formError!,
                            onClose: () => setState(() => _formError = null),
                          ),
                          const SizedBox(height: 12),
                        ],
                        _SectionCard(
                          title: '基本信息',
                          subtitle: '客户和开票日期为必填，金额按明细实时计算',
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Expanded(
                                    flex: 3,
                                    child: _Field(
                                      label: '客户',
                                      child: _ClientDropdown(
                                        clients: _clients,
                                        value: _clientId,
                                        onChanged: (value) {
                                          setState(() => _clientId = value);
                                        },
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    flex: 2,
                                    child: _Field(
                                      label: '开票日期',
                                      child: _DateInput(
                                        controller: _date,
                                        onPick: () => _pickDate(_date),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    flex: 2,
                                    child: _Field(
                                      label: '到期日期（可选）',
                                      child: _DateInput(
                                        controller: _expiredDate,
                                        onPick: () => _pickDate(_expiredDate),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              if (_clients.isEmpty) ...[
                                const SizedBox(height: 10),
                                const _InlineHint(
                                  icon: Icons.info_outline_rounded,
                                  text:
                                      '当前账号没有可读客户数据。请确认账号具有客户模块权限，或先在客户模块创建客户。',
                                  expanded: true,
                                ),
                              ],
                              const SizedBox(height: 12),
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Expanded(
                                    flex: 2,
                                    child: _Field(
                                      label: '税率（%）',
                                      child: _PlainInput(
                                        controller: _taxRate,
                                        hint: '0',
                                        numeric: true,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    flex: 2,
                                    child: _Field(
                                      label: '折扣（%）',
                                      child: _PlainInput(
                                        controller: _discount,
                                        hint: '0',
                                        numeric: true,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    flex: 5,
                                    child: _Field(
                                      label: '备注（可选）',
                                      child: _PlainInput(
                                        controller: _notes,
                                        hint: '发票备注、合同号等',
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 12),
                        _SectionCard(
                          title: '发票原件',
                          subtitle:
                              '支持 PDF、PNG、JPG、JPEG、GIF、WEBP、BMP、SVG；文件不经过后端中转',
                          child: _InvoiceFileBox(
                            attachment: _attachment,
                            uploading: _uploading,
                            uploadingName: _uploadingName,
                            previewing: _previewing,
                            disabled: _submitting,
                            error: _fileError,
                            sizeLabel: _attachment == null
                                ? null
                                : _sizeLabel(_attachment!.size),
                            onImport: _importFile,
                            onPreview: _previewAttachment,
                          ),
                        ),
                        const SizedBox(height: 12),
                        _SectionCard(
                          title: '开票明细',
                          subtitle: '名称、数量、单价逐行填写，小计随行更新',
                          extra: TextButton.icon(
                            onPressed: _submitting ? null : _addLine,
                            icon: const Icon(Icons.add_rounded, size: 16),
                            label: const Text('添加明细'),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              for (
                                var index = 0;
                                index < _lines.length;
                                index++
                              )
                                Padding(
                                  padding: EdgeInsets.only(
                                    bottom: index == _lines.length - 1 ? 0 : 8,
                                  ),
                                  child: _LineItemRow(
                                    line: _lines[index],
                                    index: index,
                                    canRemove: _lines.length > 1,
                                    enabled: !_submitting,
                                    onRemove: () => _removeLine(index),
                                  ),
                                ),
                              const SizedBox(height: 12),
                              Align(
                                alignment: Alignment.centerRight,
                                child: _TotalsBox(
                                  subtotal: _subtotal,
                                  taxAmount: _taxAmount,
                                  discountAmount: _discountAmount,
                                  total: _total,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 14),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: [
                            if (!canCreate) ...[
                              const _InlineHint(
                                icon: Icons.lock_outline_rounded,
                                text: '当前账号没有发票创建权限',
                              ),
                              const SizedBox(width: 12),
                            ],
                            OutlinedButton(
                              onPressed: _submitting ? null : widget.onDone,
                              child: const Text('取消'),
                            ),
                            const SizedBox(width: 10),
                            FilledButton.icon(
                              onPressed: _submitting || _uploading || !canCreate
                                  ? null
                                  : _submit,
                              icon: _submitting
                                  ? const SizedBox(
                                      width: 16,
                                      height: 16,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: Colors.white,
                                      ),
                                    )
                                  : const Icon(
                                      Icons.check_circle_outline_rounded,
                                      size: 17,
                                    ),
                              label: Text(
                                _uploading
                                    ? '等待文件上传…'
                                    : _submitting
                                    ? '提交中…'
                                    : '创建发票',
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _InvoiceLineDraft {
  _InvoiceLineDraft({
    required String name,
    required String quantity,
    required String price,
  }) : name = TextEditingController(text: name),
       quantity = TextEditingController(text: quantity),
       price = TextEditingController(text: price);

  final TextEditingController name;
  final TextEditingController quantity;
  final TextEditingController price;

  void addListener(VoidCallback listener) {
    name.addListener(listener);
    quantity.addListener(listener);
    price.addListener(listener);
  }

  void removeListener(VoidCallback listener) {
    name.removeListener(listener);
    quantity.removeListener(listener);
    price.removeListener(listener);
  }

  void dispose() {
    name.dispose();
    quantity.dispose();
    price.dispose();
  }
}

class _InvoiceAttachment {
  const _InvoiceAttachment({
    required this.key,
    required this.name,
    required this.size,
    required this.type,
  });

  final String key;
  final String name;
  final int size;
  final String type;

  Map<String, dynamic> toJson() => {
    'key': key,
    'name': name,
    'size': size,
    'type': type,
  };
}

class _SectionCard extends StatelessWidget {
  const _SectionCard({
    required this.title,
    required this.subtitle,
    required this.child,
    this.extra,
  });

  final String title;
  final String subtitle;
  final Widget child;
  final Widget? extra;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: AppColors.border),
      ),
      padding: const EdgeInsets.fromLTRB(16, 13, 16, 15),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      style: const TextStyle(
                        fontSize: 10.5,
                        color: AppColors.faint,
                      ),
                    ),
                  ],
                ),
              ),
              ?extra,
            ],
          ),
          const SizedBox(height: 12),
          child,
        ],
      ),
    );
  }
}

class _Field extends StatelessWidget {
  const _Field({required this.label, required this.child});

  final String label;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          label,
          style: const TextStyle(
            fontSize: 11,
            color: AppColors.muted,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 6),
        child,
      ],
    );
  }
}

class _PlainInput extends StatelessWidget {
  const _PlainInput({
    required this.controller,
    this.hint = '',
    this.numeric = false,
  });

  final TextEditingController controller;
  final String hint;
  final bool numeric;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 42,
      child: TextField(
        controller: controller,
        keyboardType: numeric
            ? const TextInputType.numberWithOptions(decimal: true)
            : TextInputType.text,
        style: AppText.number,
        decoration: InputDecoration(
          hintText: hint,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 12,
            vertical: 12,
          ),
        ),
      ),
    );
  }
}

class _DateInput extends StatelessWidget {
  const _DateInput({required this.controller, required this.onPick});

  final TextEditingController controller;
  final VoidCallback onPick;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 42,
      child: TextField(
        controller: controller,
        style: AppText.number,
        decoration: InputDecoration(
          hintText: 'yyyy-MM-dd',
          isDense: true,
          contentPadding: const EdgeInsets.fromLTRB(12, 12, 4, 12),
          suffixIcon: IconButton(
            tooltip: '选择日期',
            onPressed: onPick,
            icon: const Icon(
              Icons.calendar_today_outlined,
              size: 16,
              color: AppColors.muted,
            ),
          ),
        ),
      ),
    );
  }
}

class _ClientDropdown extends StatelessWidget {
  const _ClientDropdown({
    required this.clients,
    required this.value,
    required this.onChanged,
  });

  final List<Client> clients;
  final String? value;
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 42,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.border),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: value,
          isExpanded: true,
          hint: const Text(
            '选择客户',
            style: TextStyle(fontSize: 12.5, color: AppColors.faint),
          ),
          style: const TextStyle(fontSize: 12.5, color: AppColors.ink2),
          icon: const Icon(
            Icons.keyboard_arrow_down_rounded,
            color: AppColors.muted,
          ),
          items: clients
              .where((client) => client.id.isNotEmpty)
              .map(
                (client) => DropdownMenuItem<String>(
                  value: client.id,
                  child: Text(
                    client.name.isEmpty ? client.id : client.name,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              )
              .toList(),
          onChanged: onChanged,
        ),
      ),
    );
  }
}

class _LineItemRow extends StatelessWidget {
  const _LineItemRow({
    required this.line,
    required this.index,
    required this.canRemove,
    required this.enabled,
    required this.onRemove,
  });

  final _InvoiceLineDraft line;
  final int index;
  final bool canRemove;
  final bool enabled;
  final VoidCallback onRemove;

  double get _lineTotal {
    final quantity = double.tryParse(line.quantity.text.trim()) ?? 0;
    final price = double.tryParse(line.price.text.trim()) ?? 0;
    return quantity * price;
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 9, 6, 9),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            flex: 5,
            child: _Field(
              label: '明细 ${index + 1} · 名称',
              child: _PlainInput(controller: line.name, hint: '项目 / 商品名称'),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            flex: 2,
            child: _Field(
              label: '数量',
              child: _PlainInput(controller: line.quantity, numeric: true),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            flex: 2,
            child: _Field(
              label: '单价',
              child: _PlainInput(controller: line.price, numeric: true),
            ),
          ),
          const SizedBox(width: 10),
          SizedBox(
            width: 100,
            child: _Field(
              label: '行小计',
              child: Container(
                height: 42,
                alignment: Alignment.centerRight,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Text(
                  formatMoney(_lineTotal),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink,
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
          ),
          IconButton(
            tooltip: canRemove ? '删除此行' : '至少保留一条明细',
            onPressed: enabled && canRemove ? onRemove : null,
            icon: const Icon(
              Icons.delete_outline_rounded,
              size: 18,
              color: AppColors.muted,
            ),
          ),
        ],
      ),
    );
  }
}

class _TotalsBox extends StatelessWidget {
  const _TotalsBox({
    required this.subtotal,
    required this.taxAmount,
    required this.discountAmount,
    required this.total,
  });

  final double subtotal;
  final double taxAmount;
  final double discountAmount;
  final double total;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 360,
      padding: const EdgeInsets.fromLTRB(14, 11, 14, 12),
      decoration: BoxDecoration(
        color: AppColors.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.borderSoft),
      ),
      child: Column(
        children: [
          _TotalLine(label: '小计', value: formatMoney(subtotal)),
          const SizedBox(height: 5),
          _TotalLine(label: '税额', value: formatMoney(taxAmount)),
          const SizedBox(height: 5),
          _TotalLine(
            label: '折扣',
            value: '- ${formatMoney(discountAmount)}',
            color: AppColors.warning,
          ),
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: Divider(height: 1),
          ),
          _TotalLine(label: '合计', value: formatMoney(total), emphasized: true),
        ],
      ),
    );
  }
}

class _TotalLine extends StatelessWidget {
  const _TotalLine({
    required this.label,
    required this.value,
    this.emphasized = false,
    this.color,
  });

  final String label;
  final String value;
  final bool emphasized;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: emphasized ? 12.5 : 11.5,
            fontWeight: emphasized ? FontWeight.w700 : FontWeight.w500,
            color: emphasized ? AppColors.ink : AppColors.muted,
          ),
        ),
        const Spacer(),
        Text(
          value,
          style: TextStyle(
            fontSize: emphasized ? 15 : 12.5,
            fontWeight: emphasized ? FontWeight.w700 : FontWeight.w600,
            color: color ?? (emphasized ? AppColors.brand : AppColors.ink),
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _InvoiceFileBox extends StatelessWidget {
  const _InvoiceFileBox({
    required this.attachment,
    required this.uploading,
    required this.uploadingName,
    required this.previewing,
    required this.disabled,
    required this.error,
    required this.sizeLabel,
    required this.onImport,
    required this.onPreview,
  });

  final _InvoiceAttachment? attachment;
  final bool uploading;
  final String? uploadingName;
  final bool previewing;
  final bool disabled;
  final String? error;
  final String? sizeLabel;
  final VoidCallback onImport;
  final VoidCallback onPreview;

  @override
  Widget build(BuildContext context) {
    final hasFile = attachment != null;
    final title = uploading
        ? '正在上传 ${uploadingName ?? '发票文件'}'
        : hasFile
        ? attachment!.name
        : '导入发票文件';
    final subtitle = uploading
        ? '上传期间不能提交发票，请稍候'
        : hasFile
        ? '${sizeLabel ?? ''} · 已上传'
        : 'PDF、PNG、JPG、WEBP 等格式';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.fromLTRB(14, 12, 12, 12),
          decoration: BoxDecoration(
            color: hasFile ? AppColors.successSoft : AppColors.surfaceAlt,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: hasFile ? const Color(0xFFBDE8D6) : AppColors.border,
            ),
          ),
          child: Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: hasFile ? AppColors.surface : AppColors.surface,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: AppColors.borderSoft),
                ),
                child: uploading
                    ? const Padding(
                        padding: EdgeInsets.all(10),
                        child: CircularProgressIndicator(strokeWidth: 2.4),
                      )
                    : Icon(
                        hasFile
                            ? Icons.insert_drive_file_outlined
                            : Icons.file_upload_outlined,
                        size: 20,
                        color: hasFile ? AppColors.success : AppColors.brand,
                      ),
              ),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10.5,
                        color: AppColors.muted,
                      ),
                    ),
                    if (hasFile && !uploading) ...[
                      const SizedBox(height: 2),
                      Text(
                        attachment!.key,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 9.5,
                          color: AppColors.faint,
                          fontFamily: 'Consolas',
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              if (hasFile) ...[
                const SizedBox(width: 8),
                OutlinedButton.icon(
                  onPressed: uploading || disabled || previewing
                      ? null
                      : onPreview,
                  icon: previewing
                      ? const SizedBox(
                          width: 13,
                          height: 13,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.visibility_outlined, size: 15),
                  label: Text(previewing ? '获取中…' : '预览'),
                ),
              ],
              const SizedBox(width: 8),
              OutlinedButton.icon(
                onPressed: uploading || disabled ? null : onImport,
                icon: uploading
                    ? const SizedBox(
                        width: 13,
                        height: 13,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.upload_file_outlined, size: 15),
                label: Text(
                  uploading
                      ? '上传中…'
                      : hasFile
                      ? '更换文件'
                      : '导入发票',
                ),
              ),
            ],
          ),
        ),
        if (uploading) ...[
          const SizedBox(height: 8),
          const ClipRRect(
            borderRadius: BorderRadius.all(Radius.circular(3)),
            child: LinearProgressIndicator(minHeight: 3),
          ),
        ],
        if (error != null) ...[
          const SizedBox(height: 8),
          _ErrorStrip(message: error!),
        ],
      ],
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner({required this.message, required this.onClose});

  final String message;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(11, 9, 7, 9),
      decoration: BoxDecoration(
        color: AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFF2C5C5)),
      ),
      child: Row(
        children: [
          const Icon(
            Icons.error_outline_rounded,
            size: 16,
            color: AppColors.danger,
          ),
          const SizedBox(width: 7),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(
                fontSize: 11.5,
                color: AppColors.danger,
                height: 1.35,
              ),
            ),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: onClose,
            icon: const Icon(
              Icons.close_rounded,
              size: 16,
              color: AppColors.danger,
            ),
          ),
        ],
      ),
    );
  }
}

class _ErrorStrip extends StatelessWidget {
  const _ErrorStrip({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.dangerSoft,
        borderRadius: BorderRadius.circular(7),
      ),
      child: Row(
        children: [
          const Icon(
            Icons.error_outline_rounded,
            size: 15,
            color: AppColors.danger,
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(
                fontSize: 11,
                color: AppColors.danger,
                height: 1.35,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _InlineHint extends StatelessWidget {
  const _InlineHint({
    required this.icon,
    required this.text,
    this.expanded = false,
  });

  final IconData icon;
  final String text;
  final bool expanded;

  @override
  Widget build(BuildContext context) {
    final label = Text(
      text,
      maxLines: expanded ? 2 : 1,
      overflow: TextOverflow.ellipsis,
      style: const TextStyle(fontSize: 10.5, color: AppColors.warning),
    );
    return Row(
      mainAxisSize: expanded ? MainAxisSize.max : MainAxisSize.min,
      children: [
        Icon(icon, size: 14, color: AppColors.warning),
        const SizedBox(width: 5),
        if (expanded) Expanded(child: label) else label,
      ],
    );
  }
}

class _InvoicePreviewDialog extends StatefulWidget {
  const _InvoicePreviewDialog({
    required this.attachment,
    required this.signedUrl,
    required this.expiresAt,
    required this.expiresIn,
  });

  final _InvoiceAttachment attachment;
  final String signedUrl;
  final DateTime? expiresAt;
  final int expiresIn;

  @override
  State<_InvoicePreviewDialog> createState() => _InvoicePreviewDialogState();
}

class _InvoicePreviewDialogState extends State<_InvoicePreviewDialog> {
  bool _imageFailed = false;

  String get _extension {
    final name = widget.attachment.name;
    final dot = name.lastIndexOf('.');
    if (dot < 0) return '';
    return name.substring(dot + 1).toLowerCase();
  }

  bool get _canInlineImage {
    if (_extension == 'svg') return false;
    return widget.attachment.type.startsWith('image/');
  }

  String get _expiryLabel {
    final expiresAt = widget.expiresAt;
    if (expiresAt != null) {
      return '链接有效至 ${DateFormat('HH:mm:ss').format(expiresAt.toLocal())}';
    }
    return '链接有效期约 ${widget.expiresIn} 秒';
  }

  Future<void> _openInBrowser() async {
    try {
      await Process.start('rundll32.exe', [
        'url.dll,FileProtocolHandler',
        widget.signedUrl,
      ], mode: ProcessStartMode.detached);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('打开系统浏览器失败：$error')));
    }
  }

  Future<void> _copyUrl() async {
    await Clipboard.setData(ClipboardData(text: widget.signedUrl));
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(const SnackBar(content: Text('签名预览链接已复制')));
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.surface,
      insetPadding: const EdgeInsets.all(28),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 920, maxHeight: 720),
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 14, 10, 12),
              child: Row(
                children: [
                  const Icon(
                    Icons.visibility_outlined,
                    size: 19,
                    color: AppColors.brand,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.attachment.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: AppColors.ink,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'TOS 预签名预览 · $_expiryLabel',
                          style: const TextStyle(
                            fontSize: 10.5,
                            color: AppColors.faint,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close_rounded, size: 19),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: _canInlineImage && !_imageFailed
                  ? Container(
                      color: AppColors.canvas,
                      width: double.infinity,
                      child: InteractiveViewer(
                        minScale: 0.6,
                        maxScale: 4,
                        child: Image.network(
                          widget.signedUrl,
                          fit: BoxFit.contain,
                          loadingBuilder: (context, child, progress) {
                            if (progress == null) return child;
                            return const Center(
                              child: CircularProgressIndicator(
                                strokeWidth: 2.5,
                              ),
                            );
                          },
                          errorBuilder: (context, error, stackTrace) {
                            WidgetsBinding.instance.addPostFrameCallback((_) {
                              if (mounted) setState(() => _imageFailed = true);
                            });
                            return const Center(
                              child: Text(
                                '图片无法直接显示，请使用系统浏览器打开',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: AppColors.muted,
                                ),
                              ),
                            );
                          },
                        ),
                      ),
                    )
                  : Center(
                      child: Padding(
                        padding: const EdgeInsets.all(28),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: 64,
                              height: 64,
                              decoration: BoxDecoration(
                                color: AppColors.brandSoft,
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: const Icon(
                                Icons.description_outlined,
                                size: 32,
                                color: AppColors.brand,
                              ),
                            ),
                            const SizedBox(height: 14),
                            Text(
                              _extension == 'pdf'
                                  ? 'PDF 原件已生成新的签名下载链接'
                                  : '该文件格式不支持应用内预览',
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: AppColors.ink,
                              ),
                            ),
                            const SizedBox(height: 5),
                            const Text(
                              '点击“在浏览器打开”使用系统默认程序查看',
                              style: TextStyle(
                                fontSize: 11.5,
                                color: AppColors.muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
            ),
            const Divider(height: 1),
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 11, 18, 13),
              child: Row(
                children: [
                  const Icon(
                    Icons.lock_clock_outlined,
                    size: 14,
                    color: AppColors.faint,
                  ),
                  const SizedBox(width: 5),
                  const Expanded(
                    child: Text(
                      '每次预览都会重新签发 GET URL，无需使用 AK/SK',
                      style: TextStyle(fontSize: 10.5, color: AppColors.faint),
                    ),
                  ),
                  TextButton.icon(
                    onPressed: _copyUrl,
                    icon: const Icon(Icons.copy_rounded, size: 15),
                    label: const Text('复制链接'),
                  ),
                  const SizedBox(width: 6),
                  FilledButton.icon(
                    onPressed: _openInBrowser,
                    icon: const Icon(Icons.open_in_new_rounded, size: 16),
                    label: const Text('在浏览器打开'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
