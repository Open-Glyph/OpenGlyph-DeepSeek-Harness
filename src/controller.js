/** Evidence-preserving CLI jobs; all remote submissions have durable accepted IDs. */
import { readFile, writeFile, access } from 'node:fs/promises'
import { randomUUID,createHash } from 'node:crypto'
import { join,basename } from 'node:path'
import { Cli,CliFailure,receipt } from './cli.js'
import { inputFile,outputDirectory,workspacePath } from './paths.js'
import { summary,previewRefs } from './results.js'
import { validator,validateCall } from './schema.js'
const present=path=>access(path).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error})

const RECEIPT='openglyph.dsh.receipt.v1'
const fontFiles={otf_asset:'排印字体.otf',ttf_asset:'排印字体.ttf',mapping_asset:'字形码位映射.json',
  text_asset:'可复制文字.txt',word_sample_asset:'嵌入字体示例.docx',bundle_asset:'OpenGlyph-LaTeX排印包.zip',project_asset:'可编辑造字项目.json'}

export class Controller {
  constructor(ctx,config,catalog,guides) {
    this.ctx=ctx;this.config=config;this.catalog=catalog;this.guides=guides
    this.cli=new Cli(ctx.subprocess,config)
    this.validators=new Map(catalog.tools.map(t=>[t.name,validator(t.input_schema)]))
  }

  async stage(exec,label) {
    const cwd=this.config.workspaceRoot || (exec.agent?this.ctx.workingDirectory.get(exec.agent.session):process.cwd())
    const directory=await outputDirectory(cwd,join(this.config.evidenceDirectory,label+'-'+randomUUID()))
    return {cwd,directory,signal:exec.signal,agent:exec.agent}
  }

  async run(context,args,input) {return this.cli.run(args,{...context,input})}

  async live(context) {
    const value=await this.run(context,['tools','--server'])
    const catalog=value.result||value
    if(catalog.protocol!=='guwenzi.tools.v1' || !Array.isArray(catalog.tools)) throw new Error('工具服务协议不匹配；没有提交任务。')
    return catalog
  }

  /** Validate against both packaged and live schemas BEFORE the one POST. */
  async remote(tool,args,exec,context) {
    context ||= await this.stage(exec,tool)
    if(tool==='page_prepare' && args.detail===undefined) args={...args,detail:'image'}
    this.validators.get(tool)(args)
    validateCall(tool,args)
    const live=await this.live(context)
    const current=live.tools.find(t=>t.name===tool)
    if(!current) throw new Error('当前服务未部署 '+tool+'；没有提交该任务。')
    validator(current.input_schema)(args)
    const acceptance=await this.run(context,['call',tool,'--json','-','--detach'],args)
    const accepted=acceptance.result||acceptance
    const id=accepted.job_id
    if(!/^j[a-f0-9]{32}$/.test(id||'')) throw new Error('任务接受结果不明确，不可重发；请查看本地 CLI 凭据。')
    await receipt(join(context.directory,'accepted.json'),{schema:RECEIPT,tool,arguments:args,job_id:id})
    let envelope
    try {envelope=await this.run(context,['status',id,'--wait'])}
    catch(error) {
      throw new CliFailure(error.message||'停止了等待；远端任务没有被取消。',{
        ...error.details,job_id:id,next_tool:'gwz_resume',accepted_receipt:join(context.directory,'accepted.json')})
    }
    return this.observe(tool,envelope,context,0)
  }

  async observe(tool,envelope,context,offset) {
    const path=join(context.directory,'result.json')
    await receipt(path,{schema:RECEIPT,tool,envelope})
    return this.observation(tool,envelope,path,context,offset)
  }

  async observation(tool,envelope,path,context,offset=0,imageOffset=0) {
    const result=envelope.result||{}
    const refs=previewRefs(result)
    const selected=refs.slice(imageOffset,imageOffset+this.config.imagePageSize)
    const images=[],imageFailures=[]
    for(const {asset,label} of selected) {
      try {
        const destination=join(context.directory,asset.asset_id.slice(6)+'.preview.png')
        const downloaded=await this.run(context,['asset',asset.asset_id,'--view','--output',destination])
        const image=downloaded.result||downloaded
        const data=await readFile(image.path)
        const actual=createHash('sha256').update(data).digest('hex')
        if(actual!==image.sha256) throw new Error('预览图校验失败')
        const attachment=await this.ctx.attachments.saveImage({data,mediaType:'image/png',name:label+'.png'})
        images.push({label,asset_id:asset.asset_id,attachment})
      } catch(error) {
        if(context.signal.aborted) throw error
        imageFailures.push({asset_id:asset.asset_id,message:error.message})
      }
    }
    const guide=this.guides[tool]
    return {status:envelope.status||'complete',tool,job_id:envelope.job_id||null,
      full_json:path,summary:summary(result,offset,this.config.resultPageSize),result,
      images,image_failures:imageFailures,
      image_pagination:{total:refs.length,offset:imageOffset,next_offset:imageOffset+selected.length<refs.length?imageOffset+selected.length:null},
      next_tools:guide?.next||[],
      cautions:['glyph_compose','glyph_make_font'].includes(tool)?['字体可下载不等于字形正确。用最终字体做 glyph_verify，把差异交人核定。']:[],
      paging:'完整记录未截断。用 gwz_evidence 读取后续候选或图片；预览坐标不是原图坐标。'}
  }

  async upload(args,exec,context) {
    context ||= await this.stage(exec,'上传文件')
    const file=await inputFile(context.cwd,args.file,this.config.additionalInputRoots)
    const uploaded=await this.run(context,['upload',file])
    const value=uploaded.result||uploaded
    const path=await receipt(join(context.directory,'upload.json'),{input_key:value.input_key,sha256:value.sha256,source_name:basename(file)})
    return {status:'uploaded',...value,upload_receipt:path,images:[],next_tools:['gwz_document_open','gwz_asset_import']}
  }

  async open(args,exec) {
    const context=await this.stage(exec,'文献登记')
    const value=await this.upload(args,exec,context)
    return this.remote(args.kind==='image'?'asset_import':'document_open',{input_key:value.input_key},exec,context)
  }

  async ocr(args,exec) {
    const context=await this.stage(exec,'OCR识别')
    const output=args.output_dir?await workspacePath(context.cwd,args.output_dir,{existing:Boolean(args.resume)}):join(context.directory,'result')
    const command=['ocr']
    if(args.resume)command.push('--resume')
    else{
      validateCall('text_read',args)
      const image=await inputFile(context.cwd,args.image,this.config.additionalInputRoots)
      if(await present(output))throw new Error('OCR回执目录已存在；使用gwz_ocr_resume或选择新目录。')
      command.push(image)
      if(args.layout)command.push('--layout',args.layout)
      if(args.writing_mode)command.push('--writing-mode',args.writing_mode)
      if(args.second_options)command.push('--second-options')
      if(args.character_details)command.push('--character-details')
      if(args.retrieval_threshold!==undefined)command.push('--retrieval-threshold',String(args.retrieval_threshold))
      if(args.top_k!==undefined)command.push('--top-k',String(args.top_k))
      for(const asset of args.registered_asset_ids||[])command.push('--registered-asset',asset)
    }
    try{await this.run(context,[...command,'--output',output])}
    catch(error){throw new CliFailure(error.message,{...error.details,output_dir:output,resume_tool:'gwz_ocr_resume'})}
    const full=join(output,'result.json'),envelope=JSON.parse(await readFile(full,'utf8')),result=envelope.result
    if(envelope.ok!==true||typeof result?.text!=='string')throw new Error('OCR没有返回完整结果：'+full)
    return {status:'machine_reading',job_id:envelope.job_id,full_json:full,
      text_file:join(output,'text.txt'),output_dir:output,text:result.text,complete:result.complete,
      lines:result.lines,skipped_regions:result.skipped_regions,model:result.model,
      ...(result.character_details?{character_details:true,characters:result.characters,
        detection:result.detection,retrieval_threshold:result.retrieval_threshold,top_k:result.top_k,
        confidence_calibrated:false,automatic_text_replacement:false}:{}),
      reading_verified:false,images:[],next_tools:['gwz_agent_review','gwz_typeset']}
  }

  async omni(args,exec) {
    const context=await this.stage(exec,'Omni整页识别')
    const output=args.output_dir?await workspacePath(context.cwd,args.output_dir,{existing:Boolean(args.resume)}):join(context.directory,'omni')
    const command=['omni']
    if(args.resume){
      command.push('--resume')
    }else{
      if(Boolean(args.image)===Boolean(args.asset_id))throw new Error('gwz_omni 必须且只能提供 image 或 asset_id 中的一项。')
      if(await present(output))throw new Error('Omni回执目录已存在；使用 gwz_omni_resume 或选择新目录。')
      if(args.image)command.push(await inputFile(context.cwd,args.image,this.config.additionalInputRoots))
      else command.push('--asset-id',args.asset_id)
      if(args.mode)command.push('--mode',args.mode)
    }
    try{await this.run(context,[...command,'--output',output])}
    catch(error){throw new CliFailure(error.message,{...error.details,output_dir:output,resume_tool:'gwz_omni_resume'})}
    const full=join(output,'result.json'),envelope=JSON.parse(await readFile(full,'utf8')),result=envelope.result
    if(envelope.ok!==true||typeof result?.text!=='string')throw new Error('Omni没有返回完整结果：'+full)
    const denoised=join(output,'denoised.png'),images=[]
    let denoisedPath=null
    if(await present(denoised)){
      denoisedPath=denoised
      const data=await readFile(denoised)
      const attachment=await this.ctx.attachments.saveImage({data,mediaType:'image/png',name:'omni-denoised.png'})
      images.push({label:'omni-denoised',asset_id:result.denoised_asset?.asset_id||null,attachment})
    }
    const alignment=result.alignment&&typeof result.alignment==='object'?result.alignment:null
    return {status:'machine_reading',job_id:envelope.job_id,full_json:full,
      text_file:join(output,'text.txt'),raw_text_file:join(output,'raw_text.txt'),
      denoised_image:denoisedPath,output_dir:output,
      text:result.text,raw_text:result.raw_text,mode:result.mode,mode_id:result.mode_id,
      complete:result.complete,model:result.model,
      glyph_count:Array.isArray(result.glyphs)?result.glyphs.length:0,
      detection_count:Array.isArray(result.detections)?result.detections.length:0,
      alignment_schema:alignment?.schema||null,
      alignment_pair_count:Array.isArray(alignment?.pairs)?alignment.pairs.length:0,
      reading_verified:false,images,
      next_tools:['gwz_agent_review','gwz_typeset','gwz_lexicon_head'],
      local_review_ui:'需要人工对照原页调框、看虚线粗定位或切换排印字形/原始标记校对时，可在终端运行 guwenzi-tools review-ui '+output}
  }

  async agentReview(args,exec) {
    const context=await this.stage(exec,'离线核字索引')
    const source=await inputFile(context.cwd,args.source_file,this.config.additionalInputRoots)
    const output=args.output_dir?await workspacePath(context.cwd,args.output_dir,{existing:false}):join(context.directory,'review')
    if(await present(output))throw new Error('核对输出目录已存在；请指定新的 output_dir。')
    const command=['agent','review',source,'--output',output]
    if(args.image)command.push('--image',await inputFile(context.cwd,args.image,this.config.additionalInputRoots))
    if(args.crop_results)command.push('--crop-results',await inputFile(context.cwd,args.crop_results,this.config.additionalInputRoots))
    if(args.search_results)command.push('--search-results',await inputFile(context.cwd,args.search_results,this.config.additionalInputRoots))
    for(const idx of args.units||[])command.push('--unit',String(idx))
    const ran=await this.run(context,command)
    const summaryResult=ran.result||ran
    const reviewFile=summaryResult.files?.review||join(output,'review.json')
    const index=JSON.parse(await readFile(reviewFile,'utf8'))
    const images=[]
    for(const unit of index.units||[]){
      if(images.length>=this.config.imagePageSize)break
      const rel=unit.local_crop?.file
      if(!rel)continue
      const cropPath=join(output,rel)
      if(!await present(cropPath))continue
      const data=await readFile(cropPath)
      const attachment=await this.ctx.attachments.saveImage({data,mediaType:'image/png',name:basename(cropPath)})
      images.push({label:unit.source_ref,file:cropPath,attachment})
    }
    return {status:'reviewed_evidence',output_dir:output,review_json:reviewFile,
      crops_json:summaryResult.files?.crops||null,search_json:summaryResult.files?.search||null,
      ocr_status:index.ocr_status,warnings:index.warnings||[],
      unit_count:index.unit_count,matched_detection_count:index.matched_detection_count,
      unmatched_unit_count:index.unmatched_unit_count,reader_box_overlap_count:index.reader_box_overlap_count,
      local_crop_count:index.local_crop_count,pending_crop_count:index.pending_crop_count,
      pending_search_count:index.pending_search_count,images,
      next_tools:['gwz_crop','gwz_glyph_search','gwz_lexicon_head','gwz_typeset'],
      local_review_ui:'存在未匹配/重叠字框需要可视化调框时，可在终端运行 guwenzi-tools review-ui '+source+(args.image?' --image '+args.image:'')}
  }

  async setupData(args,exec) {
    const context=await this.stage(exec,'准备本地字库')
    const command=['setup-data','--quiet']
    if(args.mirror)command.push('--mirror',args.mirror)
    if(args.force)command.push('--force')
    const ran=await this.run(context,command)
    return {status:'ready',...(ran.result||ran),images:[]}
  }

  async typeset(args,exec) {
    const context=await this.stage(exec,'CLI本地排印')
    const source=await inputFile(context.cwd,args.source_file,this.config.additionalInputRoots)
    const output=await workspacePath(context.cwd,args.output_dir,{existing:false})
    const command=['typeset',source,'--output',output]
    if(args.preview!==false)command.push('--preview')
    if(args.writing_mode)command.push('--writing-mode',args.writing_mode)
    if(args.title)command.push('--title',args.title)
    if(args.font_size!==undefined)command.push('--font-size',String(args.font_size))
    if(args.line_height!==undefined)command.push('--line-height',String(args.line_height))
    if(args.pdf)command.push('--pdf')
    if(args.no_download)command.push('--no-download')
    const ran=await this.run(context,command)
    const res=ran.result||ran
    return {status:'typeset_ready',output_dir:output,...res,images:[],
      local_workbench:'需要人机共同精修版式或导出自定义稿件时，可在终端运行 guwenzi-tools workbench '+source}
  }

  async lexiconSearch(args,exec) {
    const context=await this.stage(exec,'字头考释检索')
    const command=['lexicon','search']
    if(args.query)command.push(args.query)
    if(args.type)command.push('--type',args.type)
    if(args.rhyme)command.push('--rhyme',args.rhyme)
    if(args.initial)command.push('--initial',args.initial)
    if(args.author)command.push('--author',args.author)
    if(args.journal)command.push('--journal',args.journal)
    if(args.year)command.push('--year',args.year)
    if(args.year_from!==undefined)command.push('--year-from',String(args.year_from))
    if(args.year_to!==undefined)command.push('--year-to',String(args.year_to))
    if(args.bibtex_type)command.push('--bibtex-type',args.bibtex_type)
    if(args.has_ids)command.push('--has-ids')
    if(args.has_refs)command.push('--has-refs')
    if(args.page!==undefined)command.push('--page',String(args.page))
    if(args.page_size!==undefined)command.push('--page-size',String(args.page_size))
    const ran=await this.run(context,command)
    return {status:'lexicon_results',...(ran.result||ran),images:[]}
  }

  async lexiconHead(args,exec) {
    const context=await this.stage(exec,'字头考释详档')
    const ran=await this.run(context,['lexicon','head',args.target])
    return {status:'lexicon_head',...(ran.result||ran),images:[]}
  }

  async lexiconLit(args,exec) {
    const context=await this.stage(exec,'考释文献检索')
    const command=['lexicon','lit']
    if(args.query)command.push(args.query)
    if(args.author)command.push('--author',args.author)
    if(args.journal)command.push('--journal',args.journal)
    if(args.year)command.push('--year',args.year)
    if(args.year_from!==undefined)command.push('--year-from',String(args.year_from))
    if(args.year_to!==undefined)command.push('--year-to',String(args.year_to))
    if(args.bibtex_type)command.push('--bibtex-type',args.bibtex_type)
    if(args.page!==undefined)command.push('--page',String(args.page))
    if(args.page_size!==undefined)command.push('--page-size',String(args.page_size))
    const ran=await this.run(context,command)
    return {status:'lexicon_literature',...(ran.result||ran),images:[]}
  }

  async resume(args,exec) {
    const context=await this.stage(exec,'恢复任务')
    const response=await this.run(context,['status',args.job_id,...(args.wait?['--wait']:[])])
    const envelope=response.job_id?response:response.result
    if(['queued','running'].includes(envelope.status)) return {status:envelope.status,job_id:args.job_id,next_tools:['gwz_resume'],images:[]}
    return this.observe(envelope.request?.name||'unknown',envelope,context,0)
  }

  async stored(file,exec) {
    const context=await this.stage(exec,'证据查阅')
    const path=await inputFile(context.cwd,file)
    const record=JSON.parse(await readFile(path,'utf8'))
    if(record.schema!==RECEIPT || !record.envelope || !record.tool) throw new Error('请选择插件实际返回的 full_json 记录，不接受任意文件。')
    return {context,path,record}
  }

  async evidence(args,exec) {
    const {context,path,record}=await this.stored(args.full_json,exec)
    return this.observation(record.tool,record.envelope,path,context,args.offset||0,args.image_offset||0)
  }

  async deliver(args,exec) {
    const {context,record}=await this.stored(args.full_json,exec)
    const pack=record.envelope.result?.print_font
    if(!pack || pack.status!=='ready') throw new Error('这不是已经生成字体的造字结果。先调用 gwz_glyph_compose 或 gwz_glyph_make_font；单独登记原图不会生成字体。')
    const destination=await outputDirectory(context.cwd,join(this.config.deliverableDirectory,args.name))
    const files=[]
    for(const [field,name] of Object.entries(fontFiles)) {
      const asset=pack[field]
      if(!asset?.asset_id) continue
      const path=join(destination,name)
      try {await access(path);throw new Error('成果目录已有同名文件，请换一个 name，避免覆盖：'+name)}
      catch(error) {if(error.code!=='ENOENT') throw error}
      const response=await this.run(context,['asset',asset.asset_id,'--output',path])
      const downloaded=response.result||response
      files.push({name,path,asset_id:asset.asset_id,sha256:downloaded.sha256})
    }
    const review=pack.visual_acceptance?.status||'not_checked'
    const note='本目录是可排印候选稿。OTF/TTF 与码位映射必须一同保存；PUA 不是正式 Unicode 身份。\n'
      +'原图—最终字体比较状态：'+review+'。即使程序比较通过，也需人工核定字形和学术释读。\n'
      +'原始记录：'+args.full_json+'\n'
    await writeFile(join(destination,'排印与核对说明.txt'),note,{flag:'wx',mode:0o600})
    return {status:'printable_draft',directory:destination,files,review_status:review,human_approval_recorded:false,images:[],next_tools:['gwz_glyph_verify']}
  }
}
