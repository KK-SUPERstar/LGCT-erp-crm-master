#!/usr/bin/env node
/**
 * 从 openapi/openapi.json 生成三端类型：
 *   - next-frontend/src/lib/api-types.ts
 *   - native-desktop/lib/api_types.dart
 *
 * 用法：
 *   node scripts/gen-types.js           # 写入文件
 *   node scripts/gen-types.js --check   # 只校验，不一致则 exit 1（供 CI 用）
 *
 * 设计取舍：不引入 openapi-typescript 等重依赖，只覆盖本项目用到的
 * OpenAPI 子集（type / $ref / enum / nullable / array / format）。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SPEC_PATH = path.join(ROOT, 'openapi', 'openapi.json');
const TS_OUT = path.join(ROOT, 'next-frontend', 'src', 'lib', 'api-types.ts');
const DART_OUT = path.join(ROOT, 'native-desktop', 'lib', 'api_types.dart');

const check = process.argv.includes('--check');

function loadSpec() {
  const raw = fs.readFileSync(SPEC_PATH, 'utf8');
  return JSON.parse(raw);
}

function refName(ref) {
  return String(ref).split('/').pop();
}

/* ---------------- TypeScript ---------------- */

function tsType(schema, indent) {
  if (!schema) return 'unknown';
  if (schema.$ref) return refName(schema.$ref);
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  }
  if (schema.type === 'array') {
    const inner = tsType(schema.items, indent);
    return `Array<${inner}>`;
  }
  switch (schema.type) {
    case 'string':
      return schema.format === 'date-time' ? 'string' : 'string';
    case 'integer':
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'object': {
      if (schema.properties) return tsObject(schema, indent);
      return 'Record<string, unknown>';
    }
    default:
      return 'unknown';
  }
}

function tsObject(schema, indent) {
  const pad = ' '.repeat(indent);
  const lines = ['{'];
  for (const [key, prop] of Object.entries(schema.properties || {})) {
    const optional = schema.required ? (schema.required.includes(key) ? '' : '?') : '?';
    const nullable = prop.nullable ? ' | null' : '';
    lines.push(`${pad}  ${JSON.stringify(key)}${optional}: ${tsType(prop, indent + 2)}${nullable};`);
  }
  lines.push(`${pad}}`);
  return lines.join('\n');
}

function genTs(spec) {
  const out = [
    '// 自动生成，请勿手改。',
    '// 来源：openapi/openapi.json',
    '// 重新生成：node scripts/gen-types.js',
    '',
  ];

  const schemas = spec.components.schemas || {};
  for (const [name, schema] of Object.entries(schemas)) {
    if (Array.isArray(schema.enum)) {
      out.push(`export type ${name} = ${schema.enum.map((v) => JSON.stringify(v)).join(' | ')};`);
      out.push('');
      continue;
    }
    out.push(`export interface ${name} ${tsObject(schema, 0)}`);
    out.push('');
  }

  out.push('/** 通用 API 响应包络：{ success, result, message, ... } */');
  out.push('export interface ApiEnvelope<T> {');
  out.push('  success: boolean;');
  out.push('  result: T | null;');
  out.push('  message: string;');
  out.push('  partial?: boolean;');
  out.push('}');
  out.push('');
  return out.join('\n');
}

/* ---------------- Dart ---------------- */

function dartType(schema) {
  if (!schema) return 'dynamic';
  if (schema.$ref) return `${refName(schema.$ref)}?`;
  if (Array.isArray(schema.enum)) return 'String?';
  if (schema.type === 'array') {
    const inner = dartType(schema.items).replace(/\?$/, '');
    return `List<${inner}>?`;
  }
  switch (schema.type) {
    case 'string':
    case 'integer':
    case 'number':
      return schema.type === 'string' ? 'String?' : 'num?';
    case 'boolean':
      return 'bool?';
    case 'object':
      return 'Map<String, dynamic>?';
    default:
      return 'dynamic';
  }
}

function dartDefault(schema) {
  if (schema.$ref) return null;
  if (schema.type === 'array') return 'const []';
  return null;
}

function dartKeyName(key) {
  // Dart 字段名不能以 _ 开头，_id → id
  return key === '_id' ? 'id' : key.replace(/[^A-Za-z0-9_]/g, '_');
}

function genDart(spec) {
  const out = [
    '// 自动生成，请勿手改。',
    '// 来源：openapi/openapi.json',
    '// 重新生成：node scripts/gen-types.js',
    '',
  ];

  const schemas = spec.components.schemas || {};
  for (const [name, schema] of Object.entries(schemas)) {
    if (Array.isArray(schema.enum)) continue; // 枚举用 String 即可
    const props = Object.entries(schema.properties || {});
    if (!props.length) continue;

    out.push(`class ${name} {`);
    for (const [key, prop] of props) {
      out.push(`  final ${dartType(prop)} ${dartKeyName(key)};`);
    }
    out.push('');
    out.push(`  const ${name}({`);
    for (const [key] of props) {
      out.push(`    this.${dartKeyName(key)},`);
    }
    out.push('  });');
    out.push('');
    out.push(`  factory ${name}.fromJson(Map<String, dynamic> j) => ${name}(`);
    for (const [key, prop] of props) {
      const field = dartKeyName(key);
      const t = dartType(prop);
      let expr;
      if (t.startsWith('List<')) {
        const inner = t.slice(5, t.indexOf('>'));
        expr = `(j[${JSON.stringify(key)}] as List?)?.map((e) => ${inner}.fromJson(e as Map<String, dynamic>)).toList()`;
      } else if (t.endsWith('?') && !t.startsWith('Map') && !t.startsWith('List')) {
        const base = t.slice(0, -1);
        expr =
          base === 'String'
            ? `j[${JSON.stringify(key)}] as String?`
            : base === 'num'
              ? `(j[${JSON.stringify(key)}] as num?)`
              : base === 'bool'
                ? `(j[${JSON.stringify(key)}] as bool?)`
                : `j[${JSON.stringify(key)}] as ${base}?`;
      } else {
        expr = `j[${JSON.stringify(key)}]`;
      }
      out.push(`    ${field}: ${expr},`);
    }
    out.push('  );');
    out.push('}');
    out.push('');
  }

  return out.join('\n');
}

/* ---------------- main ---------------- */

function main() {
  const spec = loadSpec();
  const ts = genTs(spec);
  const dart = genDart(spec);

  if (check) {
    const tsCurrent = fs.existsSync(TS_OUT) ? fs.readFileSync(TS_OUT, 'utf8') : '';
    const dartCurrent = fs.existsSync(DART_OUT) ? fs.readFileSync(DART_OUT, 'utf8') : '';
    if (tsCurrent !== ts || dartCurrent !== dart) {
      console.error('类型产物与 openapi.json 不一致，请运行：node scripts/gen-types.js');
      process.exit(1);
    }
    console.log('类型产物与契约一致');
    return;
  }

  fs.writeFileSync(TS_OUT, ts, 'utf8');
  fs.writeFileSync(DART_OUT, dart, 'utf8');
  const count = Object.keys(spec.components.schemas || {}).length;
  console.log(`已生成 ${count} 个 schema：`);
  console.log(`  ${path.relative(ROOT, TS_OUT)}`);
  console.log(`  ${path.relative(ROOT, DART_OUT)}`);
}

main();