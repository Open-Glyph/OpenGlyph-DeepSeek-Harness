# OpenGlyph for DeepSeek Harness

把 OpenGlyph 古文字工具链注册为 DeepSeek Harness（`dsh`）的原生工具，让模型直接完成 **Omni-2 整页识别与上下文对齐、古文字字框/DINO 检索、字头考释文献查询、部件组字以及 CLI 原生本地排印（零 LaTeX 依赖）**，并把原图、去噪图和字形候选作为真实图像内容块交给模型核对。

## 0.6.0 主要变化

- **排印彻底切换为 CLI 原生引擎（不再依赖 LaTeX / Tectonic / XeLaTeX）**：移除旧 `gwz_latex_*` 工具，新增原生 **`gwz_typeset`** 与 **`gwz_setup_data`**，直接调用 `guwenzi-tools >= 0.9.2` 内置 6 阶段 `han_engine` 与自动下载的 `typeset-v1` 字库（优先国内魔搭镜像，备源 GitHub Releases），一步生成带嵌入字体的排印预览 HTML、可编辑 Word（`.docx`）、字体文件及缺字核查报告（装有 WeasyPrint 时可选导出 PDF）。
- **新增字头考释索引原生检索工具**：注册 **`gwz_lexicon_search`**、**`gwz_lexicon_head`**、**`gwz_lexicon_lit`**，支持简繁互通与 IDS（如 `⿱叕貝`），直接查回上古声韵（56 韵部 / 332 声母）、897 个字头多读记录与 1,168 篇考释文献（附中文标准引文与 BibTeX）。
- **与 `Open-Glyph-Skills` 完全对齐**：当前共注册 **40 个原生工具**（23 个远端原子工具 + 17 个本地/辅助工具），统一技能入口 **`/openglyph`**（兼容旧 `/openglyph-paleography`）。

## 安装

测试环境：Harness SDK **0.2.1-rc.5**，Node.js **24.9+**（含同版本桌面应用）。桌面版可在插件管理直接添加/更新本仓库并确认版本为 **0.6.0**，重载后开新会话即可。

### 1. 安装 `guwenzi-tools >= 0.9.2` 并登录账号

```sh
python3 -m pip install -U 'guwenzi-tools[fonts,review]>=0.9.2'
guwenzi-tools setup-data   # 可选：提前下载并校验本地 typeset-v1 字库（首次运行 gwz_typeset/review-ui/workbench 也会自动下载）
guwenzi-tools login
guwenzi-tools doctor --quick
```

纯本地组字排印（`gwz_typeset` / `guwenzi-tools workbench` / `review-ui`）**不需要云账号也不需要安装 LaTeX**；云端 Omni-2 识别、DINO 字形检索与字头考释索引复用 `guwenzi-tools login` 的个人授权。

### 2. 安装插件到 DSH profile

```sh
dsh plugin --profile web add github:Open-Glyph/OpenGlyph-DeepSeek-Harness#v0.6.0
dsh web
```

桌面版 profile 通常叫 `desktop`。

## 在 DeepSeek 对话框中使用

先自检：

> /openglyph 先自检，告诉我哪些能力可用、缺什么。

整页识别、核字、查考释文献并本地排印：

> /openglyph 请用 Omni-2 识别工作文件夹里的 `scan.png`，整理对齐框并核对疑字，查一下「簠」的考释文献，最后用 `gwz_typeset` 排成带嵌入字体的 Word 和 HTML 预览，保留原标记与待核定说明。

需要人工可视化拖框、看虚线 OCR 粗定位参考或一键切换「排印字形 / 原始标记」时，可在终端启动离线本机工作台：

```sh
guwenzi-tools review-ui work/openglyph/.../omni
guwenzi-tools workbench work/openglyph/.../reviewed_result.json
```

## 开发与验证

```sh
npm ci --ignore-scripts
npm test
npm run check
npm run pack:check
```

代码采用 MIT 许可，第三方数据与许可说明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。官网：[openglyph.cn](https://openglyph.cn)；通用技能包：[Open-Glyph-Skills](https://github.com/Open-Glyph/Open-Glyph-Skills)。
