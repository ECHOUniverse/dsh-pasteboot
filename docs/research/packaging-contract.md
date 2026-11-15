# 插件打包 / 加载 / 安装契约（packaging）

> 调研对象：本机全局安装的 DSH `0.2.2-rc.1`（`/Users/hanxu/.nvm/versions/node/v26.5.0/lib/node_modules/@deepseek-ai/dsh`）。
> 证据口径：文件:行号 + 原文；无法静态确认的明确标“未确认”。
> 本文件由主智能体在打包调研子智能体超时后接管完成（关键结论均为逐行核实）。

## 0. 结论速览

- 双半插件：Host 半是 Loader 行入口（`exports["."]`），Client 半是 `dsh.client` + `exports["./client"]`。
- Client bundle 必须是 `window.__ModuleLoader__.load({ id, factory(require) })` 的 factory-form CJS，`id` 必须等于包名。
- 页面基线模块表固定 11 项（见 §3），插件 bundle 只能 require 这些 + 自己 `dsh.client.external` 声明的包；React 必须 external。
- `dsh.client.inject` 是**包名数组**：声明本 bundle 依赖其“模块物化顺序”的客户端包行，只做拓扑排序（有环会抛错）。
- 安装：App「设置 → 插件 → 添加插件」会自动 `pnpm add` + 写入 `dsh.profile.bundles`；CLI `dsh plugin --profile desktop add <dir>` 只转发 pnpm，需再到插件页启用。

## 1. 版本与工具链

- `@deepseek-ai/dsh` = **0.2.2-rc.1**（`node -e "console.log(require('<dshRoot>/package.json').version)"`）。
- Node `v26.5.0`、npm `12.2.2`、pnpm `12.21.0` 可用；npm registry 可访问。
- 插件 `engines`：`node: "^22.19.0 || >=24"`、`dsh: ">=0.2.1-rc.1 <0.3.0-0"`（与已安装版本/现有插件一致）。

## 2. `dsh.client` 清单字段（解析代码）

文件：`@deepseek-ai/dsh-client-modules/lib/index.js`

1. 校验函数 `parseDshClient`（L84-104）：

```js
if (typeof decl.platform !== "string") throw ... "dsh.client.platform must be a string"
const inject = optionalStringArray(pkgName, "dsh.client.inject", decl.inject)
const external = optionalStringArray(pkgName, "dsh.client.external", decl.external)
if (decl.immediately !== void 0 && typeof decl.immediately !== "boolean") throw ...
```

2. 入口解析 `resolveMeta`（L786-797）：

```js
const decl = parseDshClient(packageName, dsh?.client)
if (decl === void 0 || decl.platform !== "web") return null
const clientRel = clientExportOf(packageName, pkg.exports)
if (clientRel === void 0) throw new Error(`client-modules: ${packageName} declares dsh.client but exports no "./client" bundle`)
```

→ **`platform` 必填且必须为 `"web"`；`exports["./client"]` 必填**（字符串或 `{default: path}` 均可，见现有官方包）。

3. `immediately`：manifest 类型注释（`dsh-client-modules/lib/types/client/manifest.d.ts:43`）“`immediately` marks stage-one prefetch”。第三方客户端插件（regeneratetitle-dsh、zoteroplugin-dsh）均设 `true`。

4. `inject` 语义（manifest.d.ts:43-46）：**“`inject` names package rows whose materialization this bundle depends on.”** 组合时按该数组做拓扑排序（`orderByModuleGraph`，L470-505）：命中行则先物化，未命中忽略；**引用自身 / 成环直接抛错**。

   官方实例（可直接对照）：
   - `@deepseek-ai/dsh-client-ui-input-trigger`：`inject: ["@deepseek-ai/dsh-api-session-controller", "@deepseek-ai/dsh-client-locale", "@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-ui-renderer"]`
   - `@deepseek-ai/dsh-client-ui-secret-mask`（同样是 user.text.node 渲染器）：`["@deepseek-ai/dsh-client-locale", "@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-ui-renderer"]`
   - `@deepseek-ai/dsh-message-quotes`：额外含 `@deepseek-ai/dsh-api-session-controller`、`@deepseek-ai/dsh-client-ui-chat`。

   → 本插件（用到 locale / slots(renderer) / uiConversation+conversation / inputTriggers / sessions）应写：
   `["@deepseek-ai/dsh-api-session-controller", "@deepseek-ai/dsh-client-locale", "@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-ui-input-trigger", "@deepseek-ai/dsh-client-ui-renderer"]`。

5. Host 半：Loader 行 `name` 解析的是包根导出 `exports["."]`，因此**必须有 host 入口**（`lib/host/index.js`，导出 `apply`/`inject`）。纯 UI 插件把 `apply` 写成空函数即可；官方 `dsh-client-ui-secret-mask` 同样有 `main: lib/index.js`。

## 3. 页面基线模块表（11 项，权威原文）

`@deepseek-ai/dsh-web-frontend/dist/assets/index-BgUyXZcc.js`：

```js
function YZ(){return{
  react: fk,
  "react/jsx-runtime": gk,
  "react-dom": xk,
  "react-dom/client": Ck,
  "@deepseek-ai/cordis": Rb,
  zod: JS,
  "@tanstack/react-virtual": rI,
  "@deepseek-ai/dsh-client-store": SI,
  "@deepseek-ai/dsh-client-ui-slots": MI,
  "@deepseek-ai/dsh-client-ui-primitives": FU,
  "@deepseek-ai/dsh-client-ui-dockkit": WZ
}}
```

- boot：`create({ boot, staticModules: YZ(), ... })`；`require(spec)` 先查 seed（`dsh-client-modules/lib/client.js` 的 `require` 实现，L834-843），命中即返回；否则按包名查已注册 factory，未命中抛 `missed the module table`。
- → 本插件只 import `react` / `react/jsx-runtime`，esbuild `external` 保留这 4 个（react/react-dom/react-dom/client/react/jsx-runtime）即可，不需要 primitives。

## 4. bundle patch 与插件启停

- Host 组合：`dsh-plugin-manager/lib/index.js:435` `bundlePatchPaths(...metadata.dsh.bundle)` → `loadOverlayPatches("dsh", file)`；`dsh.bundle.patch` 指向 `cordis.patch.yml`。
- patch 最小行（与现有插件一致）：

```yaml
- insert:
    - id: pasteboot
      name: '@hanxu131/dsh-pasteboot'
      config: {}
```

- 启停：插件页启用 = 把包名写入/移出 profile manifest 的 `dsh.profile.bundles`（`dsh-plugin-manager/lib/index.js:3064`）；移除 bundle 后 patch 不再加载，官方行为恢复。
- 设备级 profile 文件：`~/.dsh/profiles/desktop/package.json`（`dsh.profile.bundles`）+ `cordis.patch.yml`。

## 5. 安装方式

`dsh plugin --help`（真实输出）：

```
Usage: dsh plugin [options] [args...]
manage a profile's plugins by forwarding the remaining arguments to pnpm in the profile directory
  --profile <name>  the profile whose plugins to manage (initialized on first use)
```

- 推荐：**App → 设置 → 插件 → 添加插件（选择本目录）**：插件管理器负责 `pnpm add` 并把包名加入 `dsh.profile.bundles`。
- CLI：`dsh plugin --profile desktop add <目录>` 等价于在 profile 目录 `pnpm add <dir>`，**不会**自动写入 bundles；安装后需在插件页启用。安装/更新前完全退出 App。

## 6. locale / icon

- `locale/<lang>.json` 由插件页读取 `meta.title` / `meta.description`；`meta.detail` 是**相对包根、不能越界、必须存在**的 Markdown 路径（`dsh-plugin-detail/lib/index.js:269-331` `detailPath`/`localeDetail`）。
  → 本插件 `meta.detail = "docs/design.md"`（文件存在且已列入 `files`）。
- `ui` 键集合是插件页/运行期文案；本插件要求 en/zh 键完全一致（有测试保证）。
- icon：现有第三方插件统一提供 `icon.svg` + `exports["./icon"]`（regeneratetitle-dsh、zoteroplugin-dsh、toolscontrol-dsh），按此惯例即可（具体消费代码未定位，标“未确认”）。

## 7. 构建产物外壳

`window.__ModuleLoader__.load({ id, factory(require) })`，参考 `dsh-client-modules/lib/index.js` 的注册/物化：

- `load(registration)` 校验并登记 factory；`id` 即包名（`require("<pkg>/client")` 会归一化成包名 `stripClientSuffix`，L120-127）。
- factory 内是普通 CJS 体，`require` 只能解析 seed（11 项）+ 其它已注册插件 bundle；因此**除 React 外的依赖必须打进 bundle**。
- 产物须以 `window.__ModuleLoader__.load(` **开头**（design.md/verification.md E 项），注释放进 factory 体内。
- 本仓库 `scripts/build-client.mjs` 已按此生成，并在测试中断言开头、`id`、`factory`、无 `Minified React error`。

## 8. 未确认

1. 插件页图标的具体消费代码位置（按现有插件惯例实施）。
2. 插件页“添加插件”按钮在 deskop profile 下的完整交互路径（未实际点击验证）。
3. `dsh.client.external` 与 seed 之外包的关系（本插件不使用 external，依赖全部打入 bundle）。

## 9. 补充核实（打包调研子智能体，App 0.2.2-rc.3）

1. `dsh.client.inject` 在 `@deepseek-ai/dsh-package-manifest/lib/types/types.d.ts:82-95` 的注释原文：
   “Informational package-name dependencies, not Cordis service injection.”
   页面建 entry 只用 `name`（`dsh-client-modules/lib/client.js:483-491`）；`inject` 只用于“依赖包 factory 先到达”（`arriveGraphRow` :779-798）。
   **客户端服务的静态依赖**仍写在客户端模块导出的 `inject`（服务名数组），例如 regeneratetitle-dsh `export const inject = ['remote','contextMenus','locale','workspaces','slots']`。
2. Host 半最小官方样例：`@deepseek-ai/dsh-client-ui-goal/lib/index.js:1-9` → `function apply() {}`，注释 “Pure UI plugin: the empty apply exists so the plugin appears in the host cordis.yml / Loader”。
   patch 字段即 cordis `EntryOptions`（`cordis-plugin-loader/lib/types/config/entry.d.ts:6-19`）；合并规则见 `cordis-plugin-include/lib/types/patch.d.ts:3-24`（`insert` 无 id 进根；非 insert 按 id 整值覆盖，`config` 不深合并）。
3. staticModules 在 **App 0.2.2-rc.3** 产物中键完全相同（`dist/assets/index-Ciz7DZxv.js` 的 `function qJ(){...}`），且 `dsh-client-ui-renderer / dsh-client-locale / dsh-api-* / dsh-client-ui-conversation` **不在**基线 —— 只能通过 ctx 服务使用，不能 `require`；未命中直接抛错（`client.js:842`）。
4. engines 校验用 `semver.satisfies(..., { includePrerelease: true })`（`dsh-app-boot/lib/index.js:1094-1113`）：`^0.2.2` / `>=0.2.2` 在 rc.3 上**不满足**；推荐 `>=0.2.2-rc.1 <0.3.0-0`（本仓库采用）。
5. 插件页只读 `locale/*.json` 的 `meta.title/description`（`dsh-app-boot:2954-2974,3002-3043`）；`meta.detail` 由 plugin-manager 读取 markdown；**`ui` 字段 DSH 不读**（仅运行期词典用）。
6. icon：允许 svg/png/jpg/jpeg/webp、≤256 KiB，输出 data URL（`dsh-app-boot:2863-2897`）；package.json 必须导出 `./locale/*.json`、`./icon`、`./package.json`。
7. App 自带 CLI：`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`（`--version` = 0.2.2-rc.3），help 与 nvm CLI rc.1 逐字相同。
8. 单条 entry 启停：profile `cordis.patch.yml` 写 `- id: <id>\n  disabled: true`（`dsh-plugin-manager/lib/index.js:1139-1190`，调用点 :2674）；整包启停则改 `dsh.profile.bundles`。

### 版本基线说明

- Client 契约研究（composer/chat dossier）基于 profile 依赖的 **0.2.2-rc.1** 包（`~/.dsh/profiles/node_modules` 指向 nvm 全局安装）。
- App（GUI）自身的 web shell 为 **0.2.2-rc.3**，其 11 项 staticModules 与 rc.1 键集合完全一致；slot 实现由 shell 提供。
- → 跨版本缝隙只有 shell 侧 slots/primitives 实现；插件只用稳定注册字段（name/id/key/priority/order/locale/inject），升级 DSH 后仍需按 `docs/verification.md` 回归。
