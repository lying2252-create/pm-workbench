# PM 产品工作台

给产品经理用的一站式工作台：**AI 热点 → 需求文档 → 网页原型 → 交付物料**，四个模块串成一条链路，所有产出自动归集到**文件库**。

- 线上体验（GitHub Pages 静态演示）：https://lying2252-create.github.io/pm-workbench/
- 部署在 WorkBuddy 资料库里的完整版（带云端数据表、多人可用）：https://www.workbuddy.cn/space/d/7IMRRks0tmQuFikOZ4zUts

## 功能

| 模块 | 做什么 |
| --- | --- |
| AI 产品热点 | 点按钮手动拉取（不自动刷新，避免信息焦虑），来自 Hacker News + TechCrunch，按「热度 + 新鲜度」排序、来源均衡取 10 条左右 |
| 需求文档 | 输入自然语言 / 会议纪要 / 上传 docx、pptx、md、txt → 先出「需求目标确认卡」（标题、目标、目标用户、模块清单、非目标、优先级、风险）→ 确认后生成结构化 PRD，可反复修订；每轮对话都落库。生成完成后回复下方有「分享」（复制分享文案 / 复制文档链接 / 下载 Markdown）和「生成原型」（直接生成并跳到原型预览）两个按钮，不带点赞点踩 |
| 网页原型 | 依据来源可组合：需求文档 + 上传文件 + 公网链接 + 手动描述；点「下一步：确认原型目标」先弹出可编辑的确认卡（原型名称、目标与内容、页面模块），确认后再生成；三种风格（浅色 / 专业深色 / 暖色），左侧版本记录可回看、右侧 iframe 实时预览 |
| 交付物料 | 公网链接 + 从文件库选择 PRD / 原型（可多选）+ 素材内容（输入/粘贴/上传文件追加）+ 我的需求；勾选「用户使用手册 / 功能清单 / 白皮书」单选或多选，右侧 Tab 预览、复制、下载 Markdown；只写需求或只选文档/原型也可生成 |
| 文件库 | 左侧第 5 个导航：PRD、原型、物料按需求自动归集到同一个文件夹（不手工建夹 / 移动）；可多选 PRD 和原型，右上角「生成物料」一键跳到物料模块并带入所选内容，生成的物料回到同一文件夹 |

## 目录结构

```
frontend/index.html     # 单页前端（样式、交互、渲染全部内联）
private/backend.js      # 后端业务逻辑：抓取、解析、规则抽取、PRD/原型/物料模板生成
private/workbench.json  # 工具清单（15 个工具的 schema）
docs/                   # GitHub Pages 静态演示（由上面两份拷贝而来，改了源文件记得同步）
  index.html            #   前端 + 静态站点启动补丁
  backend.js            #   backend.js 的拷贝
  local-ctx.js          #   浏览器本地适配层：localStorage 当数据表、fetch 当 HTTP
smoke-test.mjs          # 后端冒烟测试（Node 直跑）
```

## 本地运行

```bash
# 结构上必须走 HTTP 服务，file:// 打开会因为 ES module 跨域限制失败
cd docs && python3 -m http.server 8899
# 浏览器访问 http://127.0.0.1:8899
```

冒烟测试（在 Node 里模拟浏览器，验证 15 个工具逐个可用）：

```bash
node smoke-test.mjs ./docs/local-ctx.js
```

## 两套运行时的差别

同一份 `backend.js` 跑在两个宿主上（新增的文档 / 原型关联与文件夹归属，复用物料表「来源地址」字段存 JSON，无需改云端表结构）：

1. **WorkBuddy 版**：后端由平台托管，数据存在云端多维表格（文档、对话、原型、物料四张表），刷新浏览器或换设备数据都在。
2. **GitHub Pages 版**：没有服务端，`docs/local-ctx.js` 把 `ctx.db`（query / addRecord / updateRecord / getRecord）实现成 localStorage，把 `ctx.http.request` 实现成 `fetch`，其余业务代码一行未改。数据只存在当前浏览器，清缓存即清空。

## 已知限制

- PRD、原型、物料都是**规则模板生成**，不调用大模型；文案质量取决于输入里有没有讲清目标、角色、模块。
- 资讯抓取依赖公开 API 的 CORS 放行，纯静态站点上 TechCrunch 偶尔取不到，Hacker News 稳定。
- 链接正文抽取只处理服务端直出的 HTML；需要登录或纯 JS 渲染的页面（公众号、小红书、飞书文档）抓不到正文，请直接粘贴文本。
- 静态版单浏览器 localStorage 约 5MB，原型 HTML 存几十个后会写不进去。
