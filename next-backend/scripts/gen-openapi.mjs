// V-06（M0 契约 C9 升级口径）：从 ERP 实际路由生成机读 openapi.json 产物。
//
// 背景：ERP 侧此前无任何机读 API 契约（控制面聚合契约 92 路径中 ERP 路径为零），
// 能力级静态枚举没有对账基线。本脚本扫描真实路由来源生成产物，供实验断言与
// 聚合契约对账引用（禁止手写与实现不符的路径）：
//   1. 显式路由：src/app/api/**/route.ts 导出的 HTTP 方法（字面路径，[x] 参数化为 {x}）；
//   2. 业务泛化路由：src/lib/business/index.ts 的 MAP（entity/action → 处理函数），
//      生成 /api/{entity}/{action} 与 /api/{entity}/{action}/{id} 两形；
//   3. 通用 CRUD：src/lib/entities.ts ENTITIES 注册表的实体集合，以参数化模板
//      表达 catch-all 分发的 list/read/create/update/delete/search/filter/summary 形态。
//
// 用法：
//   npm run openapi:gen            # 重新生成 docs/openapi/openapi.json
//   npm run openapi:check          # 重生成并与已提交产物比对，漂移则退出码 1
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'docs/openapi/openapi.json');

/** 读源码并归一 CRLF（本仓 Windows 检出为 CRLF，逐行正则统一按 LF 处理）。 */
function readSrc(rel) {
  return readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
}

/** 递归收集 src/app/api 下的 route.ts。 */
function walkRoutes(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkRoutes(p));
    else if (name === 'route.ts') out.push(p);
  }
  return out;
}

/** 路径段：[id] → {id}；[...rest] catch-all 返回 null（另行归档）。 */
function segmentToPath(seg) {
  const m = seg.match(/^\[\.\.\.(.+)\]$/);
  if (m) return null;
  return seg.replace(/^\[(.+)\]$/, '{$1}');
}

function scanExplicitRoutes() {
  const apiDir = join(root, 'src/app/api');
  const files = walkRoutes(apiDir);
  const routes = [];
  const catchallOthers = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const rel = relative(join(root, 'src/app/api'), file).replace(/\\/g, '/');
    const isCatchAll = rel.includes('[...path]');
    const docMatch = src.match(/^\/\*\*([\s\S]*?)\*\//);
    const doc = docMatch
      ? docMatch[1].split('\n').map((l) => l.replace(/^\s*\*\s?/, '').trim()).filter(Boolean).join(' ')
      : '';
    const methods = [];
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PATCH|PUT|DELETE)\b/g)) {
      if (!methods.includes(m[1])) methods.push(m[1]);
    }
    if (!methods.length) continue;
    if (isCatchAll) {
      // 主业务 catch-all（src/app/api/[...path]）已按 MAP + ENTITIES 全量展开，不在此归档；
      // 其余前端配套 catch-all（admin/setting）：动作清单以文档注释为准，不逐动作枚举
      const baseDir = dirname(rel).replace(/\\/g, '/').replace(/\[\.\.\.path\]/g, '').replace(/^\/+|\/+$/g, '');
      if (baseDir) {
        catchallOthers.push({
          path: `/api/${baseDir}/**`,
          methods: methods.sort(),
          file: relative(root, file).replace(/\\/g, '/'),
          doc,
        });
      }
      continue;
    }
    const segs = dirname(rel) === '.' ? [] : dirname(rel).split('/').map(segmentToPath);
    if (segs.some((s) => s === null)) continue;
    routes.push({
      path: '/api/' + segs.join('/'),
      methods: methods.sort(),
      file: relative(root, file).replace(/\\/g, '/'),
      doc,
    });
  }
  routes.sort((a, b) => (a.path === b.path ? (a.methods.join() < b.methods.join() ? -1 : 1) : a.path < b.path ? -1 : 1));
  return { routes, catchallOthers };
}

/** 解析 src/lib/business/index.ts 的 MAP：entity → { action: handler }。 */
function scanBusinessMap() {
  const src = readSrc('src/lib/business/index.ts');
  const mapBlock = src.match(/const MAP:\s*Record<string,\s*Record<string,\s*Handler>>\s*=\s*\{([\s\S]*?)\n\};/);
  if (!mapBlock) throw new Error('未能在 src/lib/business/index.ts 定位 MAP 定义');
  const map = {};
  let currentEntity = null;
  for (const line of mapBlock[1].split('\n')) {
    const entity = line.match(/^  ([A-Za-z0-9_]+): \{/);
    if (entity) {
      currentEntity = entity[1];
      map[currentEntity] = [];
      continue;
    }
    if (currentEntity) {
      if (/^  \},?$/.test(line)) {
        currentEntity = null;
        continue;
      }
      const action = line.match(/^    (?:(?:'([^']+)'|"([^"]+)")|([A-Za-z0-9_]+)): \w+/);
      if (action) map[currentEntity].push(action[1] || action[2] || action[3]);
    }
  }
  for (const entity of Object.keys(map)) map[entity].sort();
  return map;
}

/** 解析 src/lib/entities.ts 的 ENTITIES 顶层实体键。 */
function scanEntities() {
  const src = readSrc('src/lib/entities.ts');
  const start = src.indexOf('export const ENTITIES');
  if (start < 0) throw new Error('未能在 src/lib/entities.ts 定位 ENTITIES 定义');
  const keys = [];
  for (const line of src.slice(start).split('\n')) {
    if (/^};/.test(line)) break;
    const m = line.match(/^  ([A-Za-z0-9_]+): \{$/);
    if (m) keys.push(m[1]);
  }
  return keys.sort();
}

/** 解析 catch-all route.ts 的 READ_ACTIONS（决定泛化 action 的 GET 面）。 */
function scanReadActions() {
  const src = readSrc('src/app/api/[...path]/route.ts');
  const m = src.match(/const READ_ACTIONS = new Set\(\[([^\]]*)\]\)/);
  if (!m) throw new Error('未能在 catch-all route.ts 定位 READ_ACTIONS');
  return m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
}

function buildDocument() {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const { routes: explicit, catchallOthers } = scanExplicitRoutes();
  const map = scanBusinessMap();
  const entities = scanEntities();
  const readActions = scanReadActions();

  const paths = {};
  const put = (path, method, oper) => {
    paths[path] = paths[path] || {};
    paths[path][method] = oper;
  };
  const op = (operationId, dispatch, description, extra = {}) => ({
    operationId,
    'x-lgct-dispatch': dispatch,
    description,
    responses: { default: { description: 'ERP 统一信封 {success, result, message} 或错误信封' } },
    ...extra,
  });

  // 1) 显式路由
  for (const r of explicit) {
    for (const m of r.methods) {
      put(r.path, m.toLowerCase(), op(
        r.path.replace(/[^A-Za-z0-9]+/g, '_').replace(/_+$/, '') + '_' + m.toLowerCase(),
        'explicit-route',
        (r.doc ? r.doc + ' ' : '') + `由 scripts/gen-openapi.mjs 从 ${r.file} 扫描生成`,
        { 'x-lgct-source': r.file }
      ));
    }
  }

  // 2) 业务泛化路由（catch-all MAP）：全部动作有 POST 面；READ_ACTIONS 内动作加 GET 面；
  //    三段形（/api/{entity}/{action}/{id}）按路由实际行为提供 POST。
  for (const entity of Object.keys(map)) {
    for (const action of map[entity]) {
      const two = `/api/${entity}/${action}`;
      put(two, 'post', op(
        `${entity}_${action}_post`, 'catch-all-custom',
        `MAP 分发：${entity}/${action}（src/lib/business/index.ts）。写操作需实体模块权限，审核类动作另需动作权限；路由对自定义 action 同样接受 GET（读权限口径），此处仅登记契约常用面。`
      ));
      if (readActions.includes(action)) {
        put(two, 'get', op(`${entity}_${action}_get`, 'catch-all-custom',
          `MAP 分发只读动作：${entity}/${action}（READ_ACTIONS 口径）。`));
      }
      put(`${two}/{id}`, 'post', op(
        `${entity}_${action}_id_post`, 'catch-all-custom',
        `MAP 分发三段形：${entity}/${action}/{id}（如 purchase/audit/{id}）。`
      ));
    }
  }

  // 3) 通用 CRUD（catch-all 泛化形态）：按 ENTITIES 注册表逐实体展开字面路径，
  //    保证契约/能力引用的 api_path（如 api/supplier/list）可直接对账。
  const crudShape = (path, methods, action) => {
    for (const m of methods) {
      put(path, m, op(`crud_${action}_${m.toLowerCase()}`, 'catch-all-crud',
        `通用 CRUD 分发：${action}（catch-all [entity]/[action] 路由）。权限按实体模块校验。`
      ));
    }
  };
  for (const entity of entities) {
    crudShape(`/api/${entity}`, ['get', 'post'], 'list/create');
    crudShape(`/api/${entity}/list`, ['get'], 'list-named');
    crudShape(`/api/${entity}/{id}`, ['get', 'patch', 'delete'], 'read/update/delete');
    crudShape(`/api/${entity}/search`, ['get'], 'search');
    crudShape(`/api/${entity}/filter`, ['get'], 'filter');
    crudShape(`/api/${entity}/summary`, ['get'], 'summary');
  }

  const sortedPaths = {};
  for (const p of Object.keys(paths).sort()) sortedPaths[p] = paths[p];

  return {
    openapi: '3.1.0',
    info: {
      title: 'LGCT ERP/CRM Next.js Backend API（机读路由清单）',
      version: pkg.version,
      description: [
        '由 next-backend/scripts/gen-openapi.mjs 从真实路由扫描生成（V-06/M0 契约 C9 升级口径），',
        '禁止手写编辑；重跑 `npm run openapi:gen` 更新，`npm run openapi:check` 校验漂移。',
        '三类来源以 x-lgct-dispatch 标注：explicit-route（显式 route.ts）、catch-all-custom（业务 MAP 泛化路由）、',
        'catch-all-crud（通用 CRUD 形态，{entity} 枚举自 ENTITIES）；前端配套 catch-all（admin/setting）归档于 x-lgct-catchall-others。',
        '错误信封与权限口径见 src/lib/http 与 src/lib/auth。',
      ].join(''),
    },
    servers: [{ url: '/', description: 'ERP 后端根（dev 实例以显式 env 启动，端口见部署配置）' }],
    paths: sortedPaths,
    'x-lgct-route-stats': {
      explicitRoutes: explicit.length,
      customEntities: Object.keys(map).length,
      customActions: Object.values(map).reduce((n, a) => n + a.length, 0),
      crudEntities: entities.length,
    },
    'x-lgct-catchall-others': catchallOthers,
  };
}

function generate() {
  const doc = buildDocument();
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  const count = Object.keys(doc.paths).length;
  const ops = Object.values(doc.paths).reduce((n, p) => n + Object.keys(p).length, 0);
  console.log(`[gen-openapi] 写出 ${relative(root, OUT)}：paths=${count} operations=${ops} stats=${JSON.stringify(doc['x-lgct-route-stats'])}`);
  return doc;
}

const isCheck = process.argv.includes('--check');
const generated = generate();
if (isCheck) {
  const committed = JSON.parse(readFileSync(OUT, 'utf8'));
  if (JSON.stringify(committed) !== JSON.stringify(generated)) {
    const a = new Set(Object.keys(committed.paths));
    const b = new Set(Object.keys(generated.paths));
    const added = [...b].filter((p) => !a.has(p));
    const removed = [...a].filter((p) => !b.has(p));
    const changed = [...a].filter((p) => b.has(p) && JSON.stringify(committed.paths[p]) !== JSON.stringify(generated.paths[p]));
    console.error('[openapi:check] 产物与路由漂移：');
    for (const p of added) console.error(`  + ${p}`);
    for (const p of removed) console.error(`  - ${p}`);
    for (const p of changed) console.error(`  ~ ${p}`);
    process.exit(1);
  }
  console.log('[openapi:check] 产物与实际路由一致');
}
