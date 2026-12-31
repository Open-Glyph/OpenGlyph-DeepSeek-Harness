/** OpenGlyph native tool bundle: Omni-2 OCR, glyph evidence, paleography lexicon, composition and CLI typesetting. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Schema from '@deepseek-ai/schemastery'
import { Controller } from './controller.js'
import { modelSchema,validator } from './schema.js'
import { render } from './results.js'
import { toolJson } from './json-boundary.js'

export const name='openglyph'
export const inject=['tools','systemPrompt','skills','subprocess','shell','attachments','workingDirectory']
export const Config=Schema.object({
  cli:Schema.string().default('guwenzi-tools'),
  profile:Schema.string().default(''),
  workspaceRoot:Schema.string(),
  additionalInputRoots:Schema.array(Schema.string()).default([]),
  evidenceDirectory:Schema.string().default('work/openglyph'),
  deliverableDirectory:Schema.string().default('outputs/古文字排印'),
  imagePageSize:Schema.number().min(1).step(1).default(4),
  resultPageSize:Schema.number().min(1).step(1).default(32),
  cancelGraceMs:Schema.number().min(1).default(3000),
  diagnosticCharacters:Schema.number().min(1).step(1).default(4000),
})

export const catalog=JSON.parse(readFileSync(new URL('../data/service-tools.json',import.meta.url),'utf8'))
export const guides=JSON.parse(readFileSync(new URL('../data/tool-guides.json',import.meta.url),'utf8'))
const persona=readFileSync(new URL('../data/workflow.md',import.meta.url),'utf8')
const skillPath=fileURLToPath(new URL('../skills/openglyph/SKILL.md',import.meta.url))

const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false})
const string=description=>({type:'string',minLength:1,description})

const helperSchemas={
  gwz_check:object({}),
  gwz_catalog:object({tool_name:string('可选服务端或辅助工具名称，例如 glyph_compose、gwz_typeset、gwz_lexicon_head；省略时列出全部工具。')}),
  gwz_upload:object({file:string('用户指定的本地文件路径；仅上传，不登记文档或识字。')},['file']),
  gwz_ocr:object({image:string('用户指定的本地图片；不接受PDF/Office。'),
    layout:{type:'string',enum:['lines','page'],default:'lines'},
    writing_mode:{type:'string',enum:['horizontal-tb','vertical-rl'],default:'horizontal-tb'},
    second_options:{type:'boolean',default:false},
    character_details:{type:'boolean',default:false,description:'逐字观察、原图检测框与未校准模型分数；只适用于逐行识别。'},
    retrieval_threshold:{type:'number',minimum:0,maximum:1,description:'低于此模型分数时检索候选；需要 character_details，不改写主文。'},
    top_k:{type:'integer',minimum:1,maximum:64,default:8},
    registered_asset_ids:{type:'array',items:{type:'string'},minItems:1,description:'本人已登记的原形字资产，加入私人候选检索。'},
    output_dir:string('可选：工作文件夹内的新回执目录，供中断后恢复。')},['image']),
  gwz_ocr_resume:object({output_dir:string('gwz_ocr 错误详情或回执返回的现有目录。')},['output_dir']),
  gwz_omni:object({
    image:string('用户指定的本地书页图片（与 asset_id 二选一）；不接受 PDF。'),
    asset_id:{...string('已登记的页图 asset_id（与 image 二选一）。'),pattern:'^asset:[a-f0-9]{64}$'},
    mode:{type:'string',enum:['fast','thorough'],default:'fast',description:'fast 为快速模式，thorough 为精读模式。'},
    output_dir:string('可选：工作文件夹内的新回执目录，供中断后恢复或交给 guwenzi-tools review-ui / gwz_typeset。'),
  }),
  gwz_omni_resume:object({output_dir:string('gwz_omni 错误详情或回执返回的现有目录。')},['output_dir']),
  gwz_agent_review:object({
    source_file:string('gwz_omni 或 gwz_ocr 返回的 result.json 路径。'),
    image:string('可选：与该页完全一致的原图路径，用于本地无损裁片核字。'),
    units:{type:'array',items:{type:'integer',minimum:0},minItems:1,description:'可选：仅核对指定的零基字位下标列表。'},
    crop_results:string('可选：批量裁切返回的 result.json，用于回填并规划 DINO 检索。'),
    search_results:string('可选：批量 DINO 检索返回的 result.json，用于回填到原字位。'),
    output_dir:string('可选：工作文件夹内的新核对输出目录。'),
  },['source_file']),
  gwz_setup_data:object({
    mirror:{type:'string',enum:['auto','modelscope','github'],default:'auto',description:'本地 typeset-v1 字库镜像源，默认 auto（先魔搭后 GitHub Releases）。'},
    force:{type:'boolean',default:false,description:'已安装且校验通过时是否强制重新下载。'},
  }),
  gwz_typeset:object({
    source_file:string('待排印的本地文件：UTF-8 文本（含 <ids>/<gw:> 标记）、Omni/OCR result.json、review-ui 导出的 reviewed_result.json 或工作台草稿。'),
    output_dir:string('工作文件夹内的新输出目录，保存排印 HTML、Word (.docx)、嵌入字体与缺字报告。'),
    preview:{type:'boolean',default:true,description:'是否同时生成本地排印预览 HTML 与未解析标记报告。'},
    writing_mode:{type:'string',enum:['horizontal-tb','vertical-rl','vertical-lr'],description:'排版方向：横排 horizontal-tb、传统竖排右起 vertical-rl 或竖排左起 vertical-lr。'},
    title:string('可选：文稿标题。'),
    font_size:{type:'integer',minimum:14,maximum:56,description:'正文字号（CSS px，14–56）。'},
    line_height:{type:'number',minimum:1,maximum:3,description:'行高倍数（1–3）。'},
    pdf:{type:'boolean',default:false,description:'是否尝试同时导出 PDF（需本机安装 WeasyPrint 与 Pango）。'},
    no_download:{type:'boolean',default:false,description:'缺少 typeset-v1 时禁止自动下载。'},
  },['source_file','output_dir']),
  gwz_lexicon_search:object({
    query:string('可选：关键词（汉字、IDS 如 ⿱叕貝、上古韵部/声母、作者、篇名或按语，简繁互通）。'),
    type:{type:'string',enum:['all','heads','literature'],default:'all',description:'检索范围：all（字头+文献）、heads（仅字头）或 literature（仅文献）。'},
    rhyme:string('可选：按上古韵部筛选（如 魚 / 鱼 / -a魚）。'),
    initial:string('可选：按上古声母筛选（如 PA / MOK）。'),
    author:string('可选：按文献作者筛选。'),
    journal:string('可选：按期刊或出版物筛选。'),
    year:string('可选：按年份精确筛选。'),
    year_from:{type:'integer',minimum:1800,maximum:2100},
    year_to:{type:'integer',minimum:1800,maximum:2100},
    bibtex_type:{type:'string',enum:['article','book','inproceedings','misc','phdthesis','mastersthesis','incollection']},
    has_ids:{type:'boolean',default:false},
    has_refs:{type:'boolean',default:false},
    page:{type:'integer',minimum:1,default:1},
    page_size:{type:'integer',minimum:1,maximum:100,default:24},
  }),
  gwz_lexicon_head:object({
    target:string('字头编号（如 802001）、单个汉字（如 簠）或 IDS（如 ⿱叕貝），返回上古声韵、多读、考释文献、按语与 BibTeX。'),
  },['target']),
  gwz_lexicon_lit:object({
    query:string('可选：文献编号（如 1655328 返回单篇完整 BibTeX 与涉及字头）或检索关键词（篇名/作者/按语，简繁互通）。'),
    author:string('可选：作者筛选。'),
    journal:string('可选：期刊/出版社筛选。'),
    year:string('可选：年份筛选。'),
    year_from:{type:'integer',minimum:1800,maximum:2100},
    year_to:{type:'integer',minimum:1800,maximum:2100},
    bibtex_type:{type:'string',enum:['article','book','inproceedings','misc','phdthesis','mastersthesis','incollection']},
    page:{type:'integer',minimum:1,default:1},
    page_size:{type:'integer',minimum:1,maximum:100,default:24},
  }),
  gwz_open:object({file:string('用户指定的本地文件路径，默认仅限当前工作文件夹。'),
    kind:{type:'string',enum:['document','image'],default:'document',description:'PDF/论文用 document；单独字图用 image。'}},['file']),
  gwz_resume:object({job_id:{...string('已经接受的真实任务编号；本工具只查询/等待，不会重新提交。'),pattern:'^j[a-f0-9]{32}$'},
    wait:{type:'boolean',default:true}},['job_id']),
  gwz_evidence:object({full_json:string('之前工具返回的 full_json 原始记录路径。'),
    offset:{type:'integer',minimum:0,default:0,description:'候选/部件列表的偏移，不是 PDF 页码。'},
    image_offset:{type:'integer',minimum:0,default:0,description:'预览图列表的偏移；继续查看全部候选图页。'}},['full_json']),
  gwz_deliver:object({full_json:string('gwz_glyph_compose 或 gwz_glyph_make_font 返回的 full_json；必须含 print_font.status=ready。'),
    name:{...string('新成果文件夹名称，不含斜线；如 清华简第32页-排印候选稿。'),pattern:'^(?!\\.{1,2}$)[^/\\\\\\x00-\\x1f]+$'}},['full_json','name']),
}

const helperMeta=[
  {name:'gwz_check',title:'检查 OpenGlyph 连接',description:'检查 CLI 登录、云端服务健康与字头考释索引可用状态，不运行识别模型。未登录时提示用户在终端运行 guwenzi-tools login。'},
  {name:'gwz_catalog',title:'查看工具接口说明',description:'查每个远端原子工具与本地辅助工具的用途、完整输入 Schema、返回字段与后续动作；只查说明，不运行模型。'},
  {name:'gwz_open',title:'上传并登记文献',description:'上传用户指定的本地 PDF/图像/Office 并登记身份。返回 document_id 或图像 asset_id；不会 OCR，不处理未指定页。'},
  {name:'gwz_upload',title:'上传文件',description:'仅上传用户指定文件，返回 input_key、sha256 与大小；一般任务直接 gwz_open 会自动完成上传与登记。'},
  {name:'gwz_omni',title:'Omni-2 整页识别',description:'用 OpenGlyph-Omni-2 对整页古籍或论文图做 OCR/IDS、独立检测框、上下文对齐（alignment）与去噪图输出。返回原始标记、完整 JSON 与去噪预览，可直接交给 gwz_agent_review、gwz_typeset 或终端 guwenzi-tools review-ui。中断后用 gwz_omni_resume。'},
  {name:'gwz_omni_resume',title:'恢复 Omni-2 整页识别',description:'从已接受的 Omni 回执目录恢复查询与下载，沿用原上传和任务编号，不重复提交。'},
  {name:'gwz_agent_review',title:'离线对齐与疑字索引',description:'离线整理 Omni/OCR 回执：结合几何锚点与 Omni-2 上下文对齐头（cli_plus_context）配对独立检测框，输出 review.json、可选本地裁片和 crops.json/search.json；不发起远端推理。'},
  {name:'gwz_ocr',title:'识别图片文字（旧逐行）',description:'旧逐行 OCR-IDS 入口（如服务端仍开放 text_read 时可用）；常规整页识别优先用 gwz_omni。中断后使用 gwz_ocr_resume。'},
  {name:'gwz_ocr_resume',title:'恢复图片识别',description:'从已接受的旧逐行 OCR 回执目录恢复，沿用原上传和任务，不重复 POST。'},
  {name:'gwz_setup_data',title:'安装本地排印字库',description:'下载并 SHA-256 校验 guwenzi-tools 的本地 typeset-v1 字库（~85 MB，优先国内魔搭镜像，备源 GitHub Releases），供 gwz_typeset、review-ui 和 workbench 离线组字排印使用。'},
  {name:'gwz_typeset',title:'CLI 本地组字与排印',description:'使用 guwenzi-tools 原生 6 阶段 han_engine 引擎将 UTF-8 文本（含 <ids>/<gw:> 标记）、Omni/OCR result.json 或校订稿直接排印为 HTML 预览、可编辑 Word (.docx)、嵌入字体与缺字报告（不依赖 LaTeX/TeX 引擎）。'},
  {name:'gwz_lexicon_search',title:'检索字头考释索引',description:'在 OpenGlyph 古文字字头考释索引中按关键词（汉字/IDS/作者/篇名/按语，简繁互通）及上古韵部、声母、年份筛选字头与考释文献。'},
  {name:'gwz_lexicon_head',title:'查看单字考释详档',description:'按字头编号、汉字或 IDS 查询单字的上古声韵、多读记录、全部考释文献、按语、中文标准引文与 BibTeX。'},
  {name:'gwz_lexicon_lit',title:'检索或查看考释文献',description:'按篇名/作者/期刊/年份检索考释书目，或按文献编号取得完整 BibTeX、中文引文及本文涉及的全部字头。'},
  {name:'gwz_resume',title:'恢复已有任务',description:'按真实 job_id 恢复查询/等待；用于取消等待或掉线后续接，不重复上传或 POST。'},
  {name:'gwz_evidence',title:'查看后续证据',description:'查看已有记录的后续候选/部件以及后续图页；原始 JSON 保留全部结果，按 next_offset 继续。'},
  {name:'gwz_deliver',title:'交付排印字体与文档',description:'从已生成字体的实际造字记录交付 OTF、TTF、码位映射、可复制文字与嵌入字体 Word；不把中间 PNG 充当排印成果，不覆盖旧目录文件。'},
]

/** Register all contributions as Cordis effects; unloading removes them together. */
export function apply(ctx,config) {
  const controller=new Controller(ctx,config,catalog,guides)
  const register=(tool,description,schema,execute,title)=>{
    const check=validator(schema)
    ctx.tools.register({name:tool,description,parameters:modelSchema(schema),
      output:{schema:{type:'object',additionalProperties:true},render},
      async execute(args,exec){
        check(args)
        try{return toolJson(await execute(args,exec))}
        catch(error){
          const details=error.details||{}
          throw new Error(error.message+(Object.keys(details).length?'\n恢复信息：'+JSON.stringify(details):''))
        }
      },
      isConcurrencySafe:()=>tool!=='gwz_deliver'&&tool!=='gwz_typeset'&&tool!=='gwz_setup_data',
      presentCall:()=>({card:'generic',title,kind:tool.includes('search')||tool.includes('lexicon')?'search':'execute'}),
    })
  }
  for(const row of catalog.tools) {
    const guide=guides[row.name]
    if(!guide)throw new Error('缺少工具说明：'+row.name)
    const schema=structuredClone(row.input_schema)
    if(row.name==='page_prepare')schema.properties.detail.default='image'
    register('gwz_'+row.name,guide.purpose+' 返回：'+guide.returns+' 后续：'+guide.next.join('、'),schema,
      (args,exec)=>controller.remote(row.name,args,exec),guide.title)
  }

  const metaByName=Object.fromEntries(helperMeta.map(m=>[m.name,m]))
  const regHelper=(name,execute)=>{
    const m=metaByName[name]
    register(name,m.description,helperSchemas[name],execute,m.title)
  }

  regHelper('gwz_check',async(_args,exec)=>{
    const context=await controller.stage(exec,'连接检查')
    let remote
    try{const value=await controller.run(context,['doctor','--quick']);remote={status:'ready',summary:value.result||value}}
    catch(error){remote={status:'needs_setup',message:error.message,fix:'在终端完成 guwenzi-tools login；纯本地排印（gwz_typeset）不要求云账号。'}}
    let lexicon
    try{const lv=await controller.run(context,['lexicon','status']);lexicon=lv.result||lv}
    catch(error){lexicon={available:false,message:error.message}}
    return {status:remote.status==='ready'?'ready':'partial',remote,lexicon,
      local_typeset:'使用 gwz_typeset 本地组字排印（首次运行自动下载并校验 typeset-v1，或先运行 gwz_setup_data）；无需 LaTeX。',images:[]}
  })
  regHelper('gwz_catalog',async args=>{
    if(args.tool_name){
      const helper=metaByName[args.tool_name]||metaByName['gwz_'+args.tool_name]
      if(helper)return {status:'reference',tool:helper.name,title:helper.title,purpose:helper.description,input_schema:helperSchemas[helper.name],images:[]}
      const row=catalog.tools.find(r=>r.name===args.tool_name||('gwz_'+r.name)===args.tool_name)
      if(!row)throw new Error('工具不存在；使用不带 tool_name 的 gwz_catalog 列举。')
      return {status:'reference',schema_source:catalog.source,tool:row.name,...guides[row.name],input_schema:row.input_schema,images:[]}
    }
    return {status:'reference',schema_source:catalog.source,tools:[
      ...catalog.tools.map(r=>({name:'gwz_'+r.name,title:guides[r.name].title,purpose:guides[r.name].purpose})),
      ...helperMeta.map(m=>({name:m.name,title:m.title,purpose:m.description})),
    ],examples:'示例中的占位身份必须换成工具实际返回的 ID。每次远端调用还会用实时 Schema 再校验。',images:[]}
  })
  regHelper('gwz_open',(args,exec)=>controller.open({kind:'document',...args},exec))
  regHelper('gwz_upload',(args,exec)=>controller.upload(args,exec))
  regHelper('gwz_ocr',(args,exec)=>controller.ocr(args,exec))
  regHelper('gwz_ocr_resume',(args,exec)=>controller.ocr({...args,resume:true},exec))
  regHelper('gwz_omni',(args,exec)=>controller.omni(args,exec))
  regHelper('gwz_omni_resume',(args,exec)=>controller.omni({...args,resume:true},exec))
  regHelper('gwz_agent_review',(args,exec)=>controller.agentReview(args,exec))
  regHelper('gwz_setup_data',(args,exec)=>controller.setupData(args,exec))
  regHelper('gwz_typeset',(args,exec)=>controller.typeset(args,exec))
  regHelper('gwz_lexicon_search',(args,exec)=>controller.lexiconSearch(args,exec))
  regHelper('gwz_lexicon_head',(args,exec)=>controller.lexiconHead(args,exec))
  regHelper('gwz_lexicon_lit',(args,exec)=>controller.lexiconLit(args,exec))
  regHelper('gwz_resume',(args,exec)=>controller.resume({wait:true,...args},exec))
  regHelper('gwz_evidence',(args,exec)=>controller.evidence(args,exec))
  regHelper('gwz_deliver',(args,exec)=>controller.deliver(args,exec))

  ctx.systemPrompt.section({name:'openglyph-paleography',order:450,text:persona,interpolate:false})
  const raw=readFileSync(skillPath,'utf8')
  const body=raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u,'')
  for(const skillName of ['openglyph','openglyph-paleography'])ctx.skills.register({name:skillName,
    description:skillName==='openglyph'?'OpenGlyph统一入口：自检、Omni-2 整页识别与对齐、字头考释检索、古文字框字/检索/组字与 CLI 本地排印。':'OpenGlyph旧入口，兼容原会话；新会话优先 /openglyph。',
    invocation:{modelInvocable:true,userInvocable:true},source:'bundled',path:skillPath,content:body,
    resourceBase:{kind:'directory',path:fileURLToPath(new URL('../skills/openglyph/',import.meta.url))}})
}
