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

function dartBaseType(schema, schemas) {
  if (!schema) return 'dynamic';
  if (schema.$ref) {
    const name = refName(schema.$ref);
    const target = (schemas || {})[name];
    // 枚举 / 标量组件在 Dart 侧压平成原生类型，不生成包装类
    if (target && !target.properties) {
      if (Array.isArray(target.enum) || target.type === 'string') return 'String';
      if (target.type === 'integer' || target.type === 'number') return 'num';
      if (target.type === 'boolean') return 'bool';
    }
    return name;
  }
  if (Array.isArray(schema.enum)) return 'String';
  if (schema.type === 'array') return `List<${dartBaseType(schema.items, schemas)}>`;
  switch (schema.type) {
    case 'string':
      return 'String';
    case 'integer':
    case 'number':
      return 'num';
    case 'boolean':
      return 'bool';
    case 'object':
      return 'Map<String, dynamic>';
    default:
      return 'dynamic';
  }
}

function dartType(schema, schemas) {
  const base = dartBaseType(schema, schemas);
  return `${base}?`;
}

function dartFromJsonExpr(key, schema, schemas) {
  const base = dartBaseType(schema, schemas);
  const raw = `j[${JSON.stringify(key)}]`;
  if (base.startsWith('List<')) {
    const inner = base.slice(5, -1);
    switch (inner) {
      case 'String':
        return `(${raw} as List?)?.map((e) => e as String).toList()`;
      case 'num':
        return `(${raw} as List?)?.map((e) => e as num).toList()`;
      case 'bool':
        return `(${raw} as List?)?.map((e) => e as bool).toList()`;
      case 'dynamic':
        return `(${raw} as List?)`;
      default:
        return `(${raw} as List?)?.map((e) => ${inner}.fromJson(e as Map<String, dynamic>)).toList()`;
    }
  }
  switch (base) {
    case 'String':
      return `${raw} as String?`;
    case 'num':
      return `(${raw} as num?)`;
    case 'bool':
      return `(${raw} as bool?)`;
    case 'Map<String, dynamic>':
      return `${raw} as Map<String, dynamic>?`;
    case 'dynamic':
      return raw;
    default:
      return `${raw} == null ? null : ${base}.fromJson(${raw} as Map<String, dynamic>)`;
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
      out.push(`  final ${dartType(prop, schemas)} ${dartKeyName(key)};`);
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
      out.push(`    ${field}: ${dartFromJsonExpr(key, prop, schemas)},`);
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