---
name: openglyph
description: OpenGlyph统一入口：自检、OpenGlyph-Omni-2 整页识别与上下文对齐、古文字字框/DINO 检索、字头考释文献查询、部件组字与 guwenzi-tools 本地原生排印（零 LaTeX 依赖）。
---

# 古文字校读、考释与排印

先明确用户要拿到什么，检查已有图片、文字、回执、字体和草稿。从能直接推进目标的材料开始，按需调用原生 `gwz_*` 工具，不要把命令清单当作交付，也不用把所有工具跑完一遍。

## 统一入口与首次自检

用户输入 `/openglyph` 会加载这份完整流程。若用户只输入技能名而未给任务，先调用 `gwz_check`，简要报告云端连接、字头考释索引与本地排印能力是否就绪，再等待用户给出文件或问题；不自动扫描工作文件夹或启动付费模型测试。

## 按任务选路径

| 用户想做什么 | 推荐路径 | 验收要点 |
| --- | --- | --- |
| 整页古籍/论文识别 | `gwz_omni`（`OpenGlyph-Omni-2`，`fast`/`thorough`，中断用 `gwz_omni_resume`）→ `gwz_agent_review` | 核对 `complete`、空页与 `<ids>`/`<gw:>` 标记；不把 `glyphs` 与 `detections` 按序号硬配 |
| 核查疑字 / 调框 / DINO 查形 | `gwz_agent_review(image=原图)` 本地裁字 → 需可视化调框时建议终端运行 `guwenzi-tools review-ui`；需云端检索时 `gwz_crop` → `gwz_glyph_search` | 看真实原图与候选图再判断，DINO 高分不等于学术释读 |
| 查字头上古声韵与历代考释文献 | `gwz_lexicon_head`（传汉字/IDS/编号）、`gwz_lexicon_search`、`gwz_lexicon_lit` | 简繁互通；保留中文标准引文与 BibTeX，核对原书后再下断语 |
| 部件组字或原形制字 | 优先 `gwz_typeset`（基于 6 阶段 `han_engine` 直接渲染 `<ids>`/`<gw:>`）；需单独字体资产时用 `gwz_glyph_template_search` → `gwz_glyph_template_inspect` → `gwz_glyph_compose` → `gwz_glyph_verify` → `gwz_deliver` | 核查渲染真形与原图差异；不把 PUA 码位当正式 Unicode |
| 排印交稿（HTML / Word / 字体 / PDF） | 直接调用 **`gwz_typeset`**（CLI 原生本地组字排印，无需 LaTeX）；需人机共编版式时引导运行 `guwenzi-tools workbench` | 检查未解析标记报告、嵌入字体与正文顺序，不强制使用 LaTeX |

## 整页识别与上下文对齐（Omni-2）

- 整页古籍或论文扫描页优先用 **`gwz_omni`**（`mode="fast"` 或 `"thorough"`）。它一次返回带 `<ids>`/`<gw:>` 标记的整页原文、独立检测框 `detections`、上下文对齐头 `alignment`（`openglyph.context_alignment.v1`）和去噪图 `denoised.png`。
- 拿 `gwz_omni` 的 `full_json` 调用 **`gwz_agent_review`**（有原图时传 `image`），结合几何锚点与 Omni-2 上下文对齐头（`cli_plus_context`）输出 `review.json`、本地无损裁片及远端补裁清单 `crops.json`。未获人工核对前保留 `position_verified: false`。
- 遇到重叠框、漏框或需要人工拖框调字时，告知用户在终端启动纯离线本机工作台：
  `guwenzi-tools review-ui <omni目录或result.json> [--image page.png]`
  工作台导出 `reviewed_result.json` 与 `text.txt`，可直接交给 `gwz_typeset` 排印。

## 字头考释与书目检索

- 需要查某字的上古声母、韵部、多读及历代学者考释论文时，直接调用：
  - `gwz_lexicon_head(target="簠")` 或 `gwz_lexicon_head(target="⿱叕貝")` 或 `gwz_lexicon_head(target="802001")`
  - `gwz_lexicon_search(query="赵平安", rhyme="鱼", has_refs=true)`
  - `gwz_lexicon_lit(query="陈剑", year_from=2020)`
- 检索天然支持简繁互通与 FTS5 全文匹配；引用时附中文标准引文与 BibTeX，并标明出处，不可凭摘要臆断。

## 本地原生组字与排印（无需 LaTeX）

- **排印不要再用 LaTeX / Tectonic / XeLaTeX。** `guwenzi-tools >= 0.9.2` 已内置 6 阶段 `han_engine` 组字引擎与本地排印工具：
  1. 首次使用若缺少本地字库 `typeset-v1`（~85 MB），`gwz_typeset` 会自动从国内魔搭社区（备源 GitHub Releases）下载并 SHA-256 校验到 `~/.cache/openglyph/typeset-v1`；也可先调用 `gwz_setup_data` 预装。
  2. 将校订好的 UTF-8 文稿（保留普通 Unicode、`<ids>…</ids>`、`<gw:…>`）、`gwz_omni` 输出的 `result.json` 或 `review-ui` 导出的 `reviewed_result.json` 直接交给 **`gwz_typeset`**，即可生成带嵌入字体的排印预览 HTML、可编辑 Word（`.docx`）、字体文件及缺字核查报告（若本机装有 WeasyPrint/Pango 还可传 `pdf=true` 导出 PDF）。
  3. 需要人机共同精修版式、切横竖排或实时微调 IDS 时，可引导用户在终端打开本机离线排印台 `guwenzi-tools workbench <文件>`，或使用官网的「文稿排版 (`/typeset/`)」「古籍排版 (`/classical/`)」。

## 逐字证据、云端制字与交付纪律

- 处理 PDF 指定物理页用 `gwz_open` → `gwz_page_prepare(detail="image")` → `gwz_glyph_detect`。字形 `asset_id`、文档 `document_id`、物理页码和像素 `bbox_px` 不可混用。
- 需要为特定异体生成独立可分发字体包时：`gwz_glyph_template_search` → `gwz_glyph_template_inspect` → `gwz_glyph_compose`（或无候选原形字用 `gwz_glyph_clean` → `gwz_glyph_make_font`）→ `gwz_glyph_verify` → `gwz_deliver`。
- `gwz_transcribe` 只保存人工/整理后的释文，不是 OCR；`gwz_glyph_register` 只登记原图身份，不会生成字体。
- 保留原件、机器初稿与人工修订稿；如实说明缺字、未匹配框、未核定读法与证据缺口。任务中断用 `gwz_resume` / `gwz_omni_resume` 续接，不盲目重发。
