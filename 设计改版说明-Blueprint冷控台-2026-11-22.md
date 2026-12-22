# Blueprint 冷控台 · 前端视觉改版

- 日期：2026-11-22
- 范围：`next-frontend` 全站视觉层（布局骨架、设计 token、通用组件、登录页）
- 技术栈：Next.js 16.4.5、Tailwind CSS v4、shadcn/Radix
- 设计方向：由「暖纸账本式后台」改为「Blueprint 冷控台」——冷灰画布、深海军蓝侧栏、钴蓝主色、锐角细线、工程刻度

## 一、改版目标

原界面是暖纸底 + 松墨绿 + 铜色强调的账本风格，气质偏温和。本次改为更冷静、更工程化的控制台语言：降低装饰性，提高信息密度与秩序感，让采购、库存、财务这类多表多单据场景更像一套可长期使用的作业系统。

改版以 token 层为主入口，不逐页重写业务页面，因此全站页面同步生效，后续新增页面也会自动继承。

## 二、设计语言

1. **画布**：冷雾蓝灰 `#f1f4f8`，叠加极轻的上下渐变；卡面纯白，靠细线而不是阴影分层。
2. **侧栏**：深海军蓝 `#0b1424`，二级面板 `#13213a`；图标轨 88px，叠加 24px 工程网格，激活项为实心钴蓝。
3. **主色**：钴蓝 `#1e4fd8`，深钴 `#173fb0`；电光蓝 `#5b8cff` 只用于刻度、图表和工程标记。
4. **语义色**：全部改冷调——成功 `#137a4b`、危险 `#b42318`、警告 `#945700`、信息 `#375a84`。
5. **字体**：正文 `Inter` + `Noto Sans SC`，编号/金额/英文标签使用 `Cascadia Mono`，强化单据感。
6. **形状**：标签 2px、控件 4px、卡片 6px、浮层 8px；卡片零阴影，只有 popover / drawer 保留阴影。
7. **页面标记**：页面标题左侧 3px 电光蓝竖线；区块标题前 6px 蓝色工程刻度点；指标卡顶部 2px 线。
8. **登录页**：仓库实景叠加左深右浅冷蓝渐变，左侧 `OPS CONSOLE / 05` 品牌区，右侧白色登录卡，首屏完整可见。

## 三、Token 对照

| 用途 | 旧值 | 新值 |
| --- | --- | --- |
| 页面底色 | `#f6f5f2` 暖纸 | `#f1f4f8` 冷雾蓝灰 |
| 卡片 / 浮层 | 暖白 | `#ffffff` / `#e9eff6` |
| 主文字 | 暖黑 | `#0a1220` |
| 次级文字 | 暖灰 | `#46536a` / `#7b879c` |
| 分割线 | 暖灰 | `#d7e0eb` / `#b9c6d8` |
| 品牌主色 | `#1c4638` 松墨绿 | `#1e4fd8` 钴蓝 |
| 品牌强调 | `#a8823c` 铜色 | `#5b8cff` 电光蓝 |
| 侧栏 | `#16211c` 深墨绿 | `#0b1424` 深海军蓝 |
| 侧栏面板 | 墨绿层级 | `#13213a` |
| 成功 / 危险 / 警告 / 信息 | 暖调语义色 | `#137a4b` / `#b42318` / `#945700` / `#375a84` |
| 圆角 | 卡片 8px 起 | 标签 2 / 控件 4 / 卡片 6 / 浮层 8 |
| 阴影 | 极轻卡片阴影 | 卡片归零，浮层保留 |

## 四、组件与页面改造

- **侧栏**：图标轨 72 → 88px，导航字号 11px、最大宽度 82px，解决「员工管理 / 对接与导入」被截断；Logo 改为实心钴蓝方块；面板标题加蓝色方块；底部用户区保留。
- **顶栏**：高度 56 → 64px；白底细线；面包屑前增加 `ADMIN` 等宽大写小字；搜索框改为页面底色、聚焦转白；通知按钮与头像区放大。
- **PageShell**：统一页面标题、说明、右侧操作区；标题增加 3px 蓝色竖线。
- **SectionCard**：取消阴影，标题前增加 6px 蓝色刻度点，头部与内容之间用细线分隔。
- **MetricCard**：顶部 2px 线，首指标使用电光蓝，其余使用线色；金额与数量走等宽数字。
- **FilterChip**：默认描边，激活态改为实心钴蓝 + 白字。
- **StatusTag**：由纯色底改为同色系浅底 + 细边框，降低整表的色块噪音。
- **表格**：沿用现有 `data-table` 结构，通过 token 继承新视觉；行高保持紧凑，表头改为浅灰蓝底、列头等宽小字。
- **按钮**：默认主按钮 hover 改深钴，圆角统一 `rounded-control`。
- **登录页**：品牌区与登录面板改为并排 flex 布局，修复此前两个 `min-h-screen` 竖排叠加导致登录卡被顶到首屏之外的问题；登录卡顶部 3px 钴蓝条、输入框页面底色、主按钮 44px。

## 五、改动文件

- `next-frontend/src/app/globals.css`：全站 token、字体、圆角、语义色、`.rail-grid`、`.section-mark`
- `next-frontend/src/components/kit/index.tsx`：`PageShell`、`SectionCard`、`MetricCard`、`FilterChip` 等骨架
- `next-frontend/src/components/layout/sidebar.tsx`：88px 图标轨、工程网格、激活态、Logo
- `next-frontend/src/components/layout/header.tsx`：64px 顶栏、搜索框、面包屑、通知与头像
- `next-frontend/src/app/(auth)/login/page.tsx`：登录页视觉与首屏布局修复
- `next-frontend/src/components/ui/button.tsx`：主按钮 hover 与圆角
- `next-frontend/src/components/unslop/primitives.tsx`：`StatusTag` 边框化

## 六、验收结果

- `npx tsc --noEmit`：通过，无输出。
- `npm run build`：通过，日志见 `build-frontend.log`。
- 生产前端 `http://localhost:3000` 返回 200。
- 已按 1440×900 桌面视口逐页复核：登录页、经营概览、商品管理、库存盘点、财务改价审核；侧栏文字不再截断，表格列完整，登录卡在首屏内。
- 验收截图：
  - `design-blueprint-2026-11-22/login.png`
  - `design-blueprint-2026-11-22/dashboard.png`
  - `design-blueprint-2026-11-22/product.png`
  - `design-blueprint-2026-11-22/inventory.png`

## 七、回滚方式

原暖纸账本设计已备份在：

`I:\idurar-erp-crm-master\backup\design-warm-ledger-20261122\`

包含 `globals.css`、`kit/index.tsx`、`sidebar.tsx`、`header.tsx`、登录页 `page.tsx`、`primitives.tsx`、`data-table.tsx`。整体回滚时按原路径覆盖，再执行 `npm run build` 并重启 3000 端口即可。

## 八、说明

- 本次为整体替换，不提供亮/暗主题切换；页面颜色全部由 token 驱动，后续若要增加主题，只需在 `:root` 增加一组变量并在根节点切换。
- 业务逻辑、接口、路由未改动；改版只涉及样式、布局骨架和登录页容器结构。
