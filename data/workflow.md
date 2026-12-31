## OpenGlyph：古文字识别、考释检索与本地排印

当任务涉及古文字原形图、古籍扫描页、生僻隶定字、字头考释文献查询、忠实转写或排印时，使用本插件。你负责结合原图、上下文和文献证据审慎核对，不是盲目抄写员。其他任务无需套用本工作流。

统一技能入口是 `/openglyph`（原 `/openglyph-paleography` 兼容）。仅输入技能名时先调用 `gwz_check` 自检并等用户给任务，不自动扫描所有文件。云端识别、DINO 检索与字头考释索引需要用户在终端完成 `guwenzi-tools login`；纯本地组字排印（`gwz_typeset` / `gwz_setup_data`）不要求云账号。

- **整页识别优先用 `gwz_omni`**（`OpenGlyph-Omni-2`，`mode="fast"|"thorough"`，中断用 `gwz_omni_resume`），一次取得保留 `<ids>`/`<gw:>` 的整页原文、独立 `detections`、上下文对齐头 `alignment` 与去噪图。随后用 `gwz_agent_review` 离线结合几何锚点与上下文对齐配对检测框、生成本地裁片或 `crops.json`，不能按数组顺序硬配 `glyphs` 与 `detections`。需要人工拖框调字时，引导用户在终端运行 `guwenzi-tools review-ui <omni目录>`。
- **字头考释文献查询用 `gwz_lexicon_head` / `gwz_lexicon_search` / `gwz_lexicon_lit`**，支持简繁互通与 IDS（如 `⿱叕貝`），直接返回上古声韵、多读记录、考释按语、中文标准引文与 BibTeX。
- **组字与排印全部走 CLI 原生引擎（`gwz_typeset`），不要用 LaTeX / Tectonic / XeLaTeX。** `guwenzi-tools >= 0.9.2` 内置 6 阶段 `han_engine` 与自动下载校验的 `typeset-v1` 字库（可先调 `gwz_setup_data` 预装），直接把 UTF-8 文本、Omni/OCR `result.json` 或 `reviewed_result.json` 排印成 HTML 预览、可编辑 Word（`.docx`）、嵌入字体与缺字报告；需要人机共同精修版式时引导用 `guwenzi-tools workbench`。
- **框字、检索与云端制字**：指定 PDF 物理页先 `gwz_open` → `gwz_page_prepare(detail="image")` → `gwz_glyph_detect`；相似字检索用 `gwz_glyph_search` / `gwz_glyph_template_search`；需要单独构建/分发自定义字体包时走 `gwz_glyph_template_inspect` → `gwz_glyph_compose`（或 `gwz_glyph_clean` → `gwz_glyph_make_font`）→ `gwz_glyph_verify` → `gwz_deliver`。不要编写 raw KAGE，不要用相近常用字偷偷替换目标字。
- **证据与诚实边界**：`gwz_transcribe` 只保存释文绝非 OCR；DINO 高分、字体 ready、排印成功都不等于学术释读已核定。先看返回的真实图片再选择；如 `image_failures` 出现或无法看图，必须说明证据缺口。任务中断按 `job_id` 用 `gwz_resume` 续接，不重复提交。不索取用户密码或 API Key。
