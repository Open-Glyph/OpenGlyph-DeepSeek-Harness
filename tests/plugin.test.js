import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,readFile,writeFile,mkdir,symlink,rm,readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { Context,Service } from '@deepseek-ai/cordis'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools,{assertSupportedJsonSchema} from '@deepseek-ai/dsh-tools'
import Skills from '@deepseek-ai/dsh-skill'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import * as plugin from '../src/index.js'
import { modelSchema,validator,validateCall } from '../src/schema.js'
import { workspacePath } from '../src/paths.js'
import { setTimeout as delay } from 'node:timers/promises'

const fixture=fileURLToPath(new URL('./fixture-cli.js',import.meta.url))

async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'openglyph-dsh-'))
  const ctx=new Context()
  await ctx.plugin(Prompt);await ctx.plugin(Tools);await ctx.plugin(Skills)
  class Process extends Service {
    constructor(context){super(context,'subprocess')}
    async resolveExecutable(){return fixture}
    spawn(spec){
      const child=spawn(process.execPath,[fixture,...spec.argv.slice(1)],{cwd:spec.cwd,signal:spec.signal,stdio:['pipe','pipe','pipe']})
      child.on('error',()=>{})
      child.stdin.end(spec.stdio.stdin?.data||'')
      return {stdout:child.stdout,stderr:child.stderr,done:new Promise((resolve,reject)=>{
        child.on('error',reject);child.on('close',(exitCode,signal)=>resolve({exitCode,signal}))
      }),terminate:()=>child.kill('SIGTERM')}
    }
  }
  class Attachments extends Service {
    constructor(context){super(context,'attachments')}
    async saveImage({data,mediaType,name}){
      return {id:'sha256:'+createHash('sha256').update(data).digest('hex'),mediaType,name,bytes:data.length,width:1,height:1}
    }
  }
  class WorkingDirectory extends Service {
    constructor(context){super(context,'workingDirectory')}
    get(){return root}
    async ensure(){return root}
  }
  class Shell extends Service {constructor(context){super(context,'shell')}}
  await ctx.plugin(Process);await ctx.plugin(Shell);await ctx.plugin(Attachments);await ctx.plugin(WorkingDirectory)
  const fiber=await ctx.plugin(plugin,{workspaceRoot:root})
  let count=0
  const call=(name,args,signal=new AbortController().signal)=>ctx.tools.execute({
    callId:ToolCallId('fixture-'+(++count)),name,arguments:args,signal})
  t.after(async()=>{await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})})
  return {root,ctx,fiber,call}
}

test('registers the current catalog and unload removes every contribution',async t=>{
  const {ctx,fiber}=await setup(t)
  assert.equal(ctx.tools.schemas().filter(s=>s.name.startsWith('gwz_')).length,plugin.catalog.tools.length+17)
  assert.equal(ctx.tools.schemas().filter(s=>s.name.startsWith('gwz_latex_')).length,0)
  const skill=await ctx.skills.get('openglyph')
  assert.ok(skill.invocation.userInvocable)
  assert.doesNotMatch(skill.content,/gwz_latex_compile/)
  assert.match(skill.content,/gwz_typeset/)
  assert.match(skill.content,/gwz_lexicon_head/)
  assert.match(skill.content,/gwz_omni/)
  assert.match(skill.content,/review-ui/)
  assert.ok(await ctx.skills.get('openglyph-paleography'))
  const compose=ctx.tools.get('gwz_glyph_compose')
  assert.match(compose.description,/OTF\/TTF/)
  assert.ok(compose.parameters.properties.program)
  assert.ok(compose.parameters.properties.ids)
  assert.equal(ctx.tools.get('gwz_page_prepare').parameters.properties.detail.default,'image')
  assert.ok(ctx.tools.get('gwz_text_read'))
  assert.ok(ctx.tools.get('gwz_ocr'))
  assert.ok(ctx.tools.get('gwz_ocr_resume'))
  assert.ok(ctx.tools.get('gwz_omni'))
  assert.ok(ctx.tools.get('gwz_omni_resume'))
  assert.ok(ctx.tools.get('gwz_agent_review'))
  assert.ok(ctx.tools.get('gwz_setup_data'))
  assert.ok(ctx.tools.get('gwz_typeset'))
  assert.ok(ctx.tools.get('gwz_lexicon_search'))
  assert.ok(ctx.tools.get('gwz_lexicon_head'))
  assert.ok(ctx.tools.get('gwz_lexicon_lit'))
  assert.ok(ctx.tools.get('gwz_glyph_clean'))
  assert.ok(ctx.tools.get('gwz_glyph_make_font'))
  await fiber.dispose()
  assert.equal(ctx.tools.schemas().filter(s=>s.name.startsWith('gwz_')).length,0)
})

test('image OCR returns exact OCR-IDS markup and a reusable full JSON receipt',async t=>{
  const {call,root}=await setup(t)
  await writeFile(join(root,'line.png'),Buffer.from('test image'))
  const response=await call('gwz_ocr',{image:'line.png',writing_mode:'vertical-rl',second_options:true})
  assert.equal(response.isError,false,JSON.stringify(response))
  assert.equal(response.value.text,'𤪷<gw:ebag_s093-073><ids>⿱艹⿰日月</ids>')
  assert.equal(response.value.reading_verified,false)
  const envelope=JSON.parse(await readFile(response.value.full_json,'utf8'))
  assert.equal(envelope.result.text,response.value.text)
  const rejected=await call('gwz_text_read',{asset_id:'asset:'+'a'.repeat(64),layout:'page',second_options:true})
  assert.equal(rejected.isError,true)
})

test('Omni-2 whole-page OCR and offline agent review preserve alignment and local crops',async t=>{
  const {call,root}=await setup(t)
  await writeFile(join(root,'page.png'),Buffer.from('test page'))
  const omni=await call('gwz_omni',{image:'page.png',mode:'thorough'})
  assert.equal(omni.isError,false,JSON.stringify(omni))
  assert.equal(omni.value.model.repo,'OpenGlyph/OpenGlyph-Omni-2')
  assert.equal(omni.value.mode_id,'V2_Thorough_MaxSynergy_B3')
  assert.equal(omni.value.alignment_schema,'openglyph.context_alignment.v1')
  assert.equal(omni.value.alignment_pair_count,2)
  assert.equal(omni.value.images.length,1)
  assert.match(omni.value.local_review_ui,/guwenzi-tools review-ui/)

  const resumed=await call('gwz_omni_resume',{output_dir:omni.value.output_dir})
  assert.equal(resumed.isError,false,JSON.stringify(resumed))
  assert.equal(resumed.value.text,omni.value.text)

  const review=await call('gwz_agent_review',{source_file:omni.value.full_json,image:'page.png',units:[0]})
  assert.equal(review.isError,false,JSON.stringify(review))
  assert.equal(review.value.matched_detection_count,2)
  assert.equal(review.value.unmatched_unit_count,0)
  assert.equal(review.value.local_crop_count,1)
  assert.equal(review.value.images.length,1)
  assert.match(review.value.local_review_ui,/guwenzi-tools review-ui/)

  const badOmni=await call('gwz_omni',{image:'page.png',asset_id:'asset:'+'a'.repeat(64)})
  assert.equal(badOmni.isError,true)
})

test('CLI native typesetting (no LaTeX), setup-data, and lexicon lookup work end to end',async t=>{
  const {call,root}=await setup(t)
  await writeFile(join(root,'draft.txt'),'山<ids>⿺电眉</ids>\n')

  const check=await call('gwz_check',{})
  assert.equal(check.isError,false,JSON.stringify(check))
  assert.equal(check.value.status,'ready')
  assert.equal(check.value.lexicon.counts.character_heads,897)

  const dataSetup=await call('gwz_setup_data',{mirror:'modelscope'})
  assert.equal(dataSetup.isError,false,JSON.stringify(dataSetup))
  assert.equal(dataSetup.value.verified,true)

  const ts=await call('gwz_typeset',{source_file:'draft.txt',output_dir:'outputs/typeset-demo',writing_mode:'vertical-rl',title:'测试稿'})
  assert.equal(ts.isError,false,JSON.stringify(ts))
  assert.equal(ts.value.status,'typeset_ready')
  assert.match(ts.value.local_workbench,/guwenzi-tools workbench/)

  const lexHead=await call('gwz_lexicon_head',{target:'簠'})
  assert.equal(lexHead.isError,false,JSON.stringify(lexHead))
  assert.equal(lexHead.value.id,802001)

  const lexSearch=await call('gwz_lexicon_search',{query:'簠',rhyme:'鱼',has_refs:true})
  assert.equal(lexSearch.isError,false,JSON.stringify(lexSearch))
  assert.equal(lexSearch.value.heads.total,1)

  const lexLit=await call('gwz_lexicon_lit',{query:'陈剑',year_from:2024})
  assert.equal(lexLit.isError,false,JSON.stringify(lexLit))
  assert.equal(lexLit.value.total,1)
})

test('OCR details forward threshold zero, top-k and private assets without changing the reading',async t=>{
  const {call,root}=await setup(t)
  await writeFile(join(root,'line.png'),'test image')
  const assets=['asset:'+'a'.repeat(64),'asset:'+'b'.repeat(64)]
  const response=await call('gwz_ocr',{image:'line.png',character_details:true,retrieval_threshold:0,
    top_k:12,registered_asset_ids:assets})
  assert.equal(response.isError,false,JSON.stringify(response))
  assert.equal(response.value.character_details,true)
  assert.equal(response.value.retrieval_threshold,0)
  assert.equal(response.value.top_k,12)
  assert.equal(response.value.characters[0].retrieval.candidates[0].candidate_id,'c1')
  assert.equal(response.value.automatic_text_replacement,false)
  assert.equal(response.value.confidence_calibrated,false)
  const argv=JSON.parse((await readFile(join(root,'.fixture-ocr-argv.jsonl'),'utf8')).trim())
  assert.ok(argv.includes('--character-details'))
  assert.equal(argv[argv.indexOf('--retrieval-threshold')+1],'0')
  assert.equal(argv[argv.indexOf('--top-k')+1],'12')
  assert.deepEqual(argv.flatMap((item,i)=>item==='--registered-asset'?[argv[i+1]]:[]),assets)
  for(const args of [{image:'line.png',layout:'page',character_details:true},
    {image:'line.png',retrieval_threshold:.5},{image:'line.png',character_details:true,top_k:65}]){
    const rejected=await call('gwz_ocr',args)
    assert.equal(rejected.isError,true)
  }
  assert.equal((await readFile(join(root,'.fixture-ocr-argv.jsonl'),'utf8')).trim().split('\n').length,1)
})

test('cleanup and original-font tools expose component evidence and retain unverified status',async t=>{
  const {call}=await setup(t)
  const cleaned=await call('gwz_glyph_clean',{asset_id:'asset:'+'a'.repeat(64),remove_components:[]})
  assert.equal(cleaned.isError,false,JSON.stringify(cleaned))
  const visible=JSON.parse(cleaned.content.find(row=>row.type==='text').text)
  assert.equal(visible.summary.components[0].component_id,'c0001')
  assert.equal(visible.summary.strokes_generated,false)
  assert.equal(visible.summary.automatic_component_removal,false)
  const font=await call('gwz_glyph_make_font',{asset_id:'asset:'+'a'.repeat(64),index_for_search:true})
  assert.equal(font.isError,false,JSON.stringify(font))
  const rendered=JSON.parse(font.content.find(row=>row.type==='text').text)
  assert.equal(rendered.summary.search_index.status,'ready')
  assert.equal(rendered.summary.source_font_recovered,false)
  const delivered=await call('gwz_deliver',{full_json:font.value.full_json,name:'原形字体'})
  assert.equal(delivered.isError,false,JSON.stringify(delivered))
  assert.equal(delivered.value.human_approval_recorded,false)
  assert.ok(delivered.value.files.some(row=>row.name.endsWith('.zip')))
})

test('registered-image OCR exposes its exact main text to the model even without line results',async t=>{
  const {call}=await setup(t)
  const response=await call('gwz_text_read',{asset_id:'asset:'+'a'.repeat(64),layout:'page'})
  assert.equal(response.isError,false,JSON.stringify(response))
  const visible=JSON.parse(response.content.find(row=>row.type==='text').text)
  assert.equal(visible.summary.text,'𤪷<gw:ebag_s093-073><ids>⿱艹⿰日月</ids>')
  assert.equal(visible.summary.complete,true)
  assert.equal(visible.summary.reading_verified,false)
  assert.equal(JSON.parse(await readFile(visible.full_json,'utf8')).envelope.result.text,visible.summary.text)
})

test('image → editable template → inspected nodes → compose → ordered font delivery through real DSH dispatch',async t=>{
  const {call,root}=await setup(t)
  const opened=await call('gwz_open',{file:'input.pdf'})
  // The first attempt correctly fails on the absent user file, not a network POST.
  assert.equal(opened.isError,true)
  await writeFile(join(root,'input.pdf'),'%PDF-fixture')
  const document=await call('gwz_open',{file:'input.pdf'})
  assert.equal(document.isError,false)
  const page=await call('gwz_page_prepare',{document_id:document.value.result.document_id,page:32})
  assert.equal(page.isError,false)
  assert.ok(page.content.some(b=>b.type==='image'))
  assert.equal(page.value.result.image_to_pdf_transform[2],0)
  assert.equal(Object.is(page.value.result.image_to_pdf_transform[2],-0),false)
  assert.equal(page.value.summary.source_image_original,true)
  assert.equal(page.value.summary.pixel_resampling,false)
  assert.equal(page.value.summary.image_to_pdf_transform[2],0)
  const pageFiles=await readdir(join(root,'work/openglyph'))
  const pageDir=pageFiles.find(name=>name.startsWith('page_prepare-'))
  const outputs=await readdir(join(root,'work/openglyph',pageDir))
  const raw=await Promise.all(outputs.filter(f=>f.endsWith('.stdout.json')).map(f=>readFile(join(root,'work/openglyph',pageDir,f),'utf8')))
  assert.ok(raw.some(text=>text.includes('-0.0')),'must exercise and retain Python-style negative-zero wire bytes')
  const image=page.value.result.page_asset.asset_id
  const search=await call('gwz_glyph_template_search',{asset_id:image})
  assert.equal(search.isError,false)
  const program=search.value.result.candidates[0].program
  const inspected=await call('gwz_glyph_template_inspect',{program})
  assert.equal(inspected.isError,false)
  assert.equal(inspected.value.result.nodes[0].node,'r4')
  const composed=await call('gwz_glyph_compose',{program})
  assert.equal(composed.isError,false)
  assert.equal(composed.value.result.print_font.status,'ready')
  assert.match(composed.content.find(b=>b.type==='text').text,/最终字体/)
  const deliver=await call('gwz_deliver',{full_json:composed.value.full_json,name:'第32页-候选稿'})
  assert.equal(deliver.isError,false)
  assert.equal(deliver.value.status,'printable_draft')
  assert.ok(deliver.value.files.some(f=>f.name==='排印字体.otf'))
  assert.ok(deliver.value.files.some(f=>f.name.endsWith('.zip')))
  assert.equal(deliver.value.human_approval_recorded,false)
  const posts=(await readFile(join(root,'.fixture-posts.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)
  assert.equal(posts.filter(p=>p.tool==='glyph_compose').length,1)
  assert.equal(posts.find(p=>p.tool==='page_prepare').arguments.detail,'image')
  assert.ok(!posts.some(p=>p.tool==='layout_analyze'))
})

test('full schema rejects ambiguous compose, wrong numeric range and unexpected fields before any POST',async t=>{
  const {call,root}=await setup(t)
  for(const args of [{glyph:'u4e00',ids:'⿰木木'},{program:{},kage_json:'raw'},{items:[]}]) {
    assert.equal((await call('gwz_glyph_compose',args)).isError,true)
  }
  assert.equal((await call('gwz_glyph_detect',{asset_id:'asset:'+'a'.repeat(64),confidence:1.1})).isError,true)
  await assert.rejects(readFile(join(root,'.fixture-posts.jsonl')),/ENOENT/)
})

test('queued/running status is unwrapped and never resubmitted',async t=>{
  const {call,root}=await setup(t)
  const response=await call('gwz_resume',{job_id:'j'+'0'.repeat(32),wait:false})
  assert.equal(response.isError,false)
  assert.equal(response.value.status,'running')
  await assert.rejects(readFile(join(root,'.fixture-posts.jsonl')),/ENOENT/)
})

test('cancelling a wait retains accepted job and can resume without a second POST',async t=>{
  const {call,root}=await setup(t)
  await writeFile(join(root,'.fixture-pause'),'pause only this test CLI')
  const abort=new AbortController()
  const pending=call('gwz_glyph_compose',{program:{schema:'guwenzi.template-program.v1',base:'ebag:s030-067',edits:[]}},abort.signal)
  let posts=[]
  for(let i=0;i<100;i++){
    try{posts=(await readFile(join(root,'.fixture-posts.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)}catch(error){if(error.code!=='ENOENT')throw error}
    if(posts.length)break
    await delay(20)
  }
  assert.equal(posts.length,1)
  // Let the acceptance receipt settle before cancelling the status wait.
  await delay(100);abort.abort(new Error('caller stopped waiting'))
  const cancelled=await pending
  assert.equal(cancelled.isError,true)
  await rm(join(root,'.fixture-pause'))
  const resumed=await call('gwz_resume',{job_id:posts[0].job_id})
  assert.equal(resumed.isError,false)
  const after=(await readFile(join(root,'.fixture-posts.jsonl'),'utf8')).trim().split('\n')
  assert.equal(after.length,1)
})

test('complete receipts preserve all candidates across explicit pagination, without another model job',async t=>{
  const {call,root}=await setup(t)
  const path=join(root,'result.json')
  const rows=Array.from({length:80},(_,i)=>({candidate_id:'c'+i,score:i/100}))
  await writeFile(path,JSON.stringify({schema:'openglyph.dsh.receipt.v1',tool:'glyph_search',envelope:{job_id:'j'+'a'.repeat(32),result:{candidates:rows}}}))
  const first=await call('gwz_evidence',{full_json:path,offset:0})
  const next=await call('gwz_evidence',{full_json:path,offset:32})
  assert.equal(first.isError,false);assert.equal(next.isError,false)
  assert.equal(first.value.summary.pagination.candidates.total,80)
  assert.equal(first.value.summary.pagination.candidates.next_offset,32)
  assert.equal(next.value.summary.candidates[0].candidate_id,'c32')
  assert.equal(next.value.result.candidates.length,80)
  await assert.rejects(readFile(join(root,'.fixture-posts.jsonl')),/ENOENT/)
})

test('rejects parent traversal and symlink escapes without uploading',async t=>{
  const {root,call}=await setup(t)
  const outside=await mkdtemp(join(tmpdir(),'openglyph-outside-'))
  t.after(()=>rm(outside,{recursive:true,force:true}))
  await writeFile(join(outside,'secret.pdf'),'not authorized')
  await symlink(outside,join(root,'escape'))
  await assert.rejects(workspacePath(root,'escape/secret.pdf',{existing:true}),/超出/)
  assert.equal((await call('gwz_open',{file:join(outside,'secret.pdf')})).isError,true)
  await assert.rejects(readFile(join(root,'.fixture-posts.jsonl')),/ENOENT/)
})

test('catalog explicitly distinguishes persistence from OCR, registration from composition and fidelity from ranking',async t=>{
  const {call}=await setup(t)
  const response=await call('gwz_catalog',{tool_name:'glyph_register'})
  assert.equal(response.isError,false)
  assert.match(response.value.purpose,/不会生成/)
  const transcription=await call('gwz_catalog',{tool_name:'transcribe'})
  assert.match(transcription.value.purpose,/完全不会调用 OCR/)
})

test('all generated DSH schemas contain no unsupported references or numeric constraints; strict validator keeps them',()=>{
  for(const row of plugin.catalog.tools) {
    const projected=modelSchema(row.input_schema)
    assertSupportedJsonSchema(projected)
    assert.ok(projected.type==='object')
    assert.doesNotMatch(JSON.stringify(projected),/"\$ref"|"\$defs"|"minimum"\s*:/)
  }
  const validate=validator({type:'object',properties:{x:{type:'integer',minimum:1}},required:['x'],additionalProperties:false})
  assert.deepEqual(validate({x:2}),{x:2})
  assert.throws(()=>validate({x:0}))
})

test('all 64 compose selector combinations admit exactly one mode; empty/multiple modes reject',()=>{
  const values={glyph:'u4e00',ids:'⿰木木',structure:{op:'⿰',children:[{glyph:'u6728'},{glyph:'u6728'}]},
    program:{schema:'guwenzi.template-program.v1',base:'ebag:s030-067',edits:[]},
    proposal_id:'tp'+'a'.repeat(64),items:[{glyph:'u4e00'}]}
  const entries=Object.entries(values)
  for(let mask=0;mask<64;mask++) {
    const selected=entries.filter((_,index)=>mask&(1<<index))
    const args=Object.fromEntries(selected)
    if(args.proposal_id&&!args.items)args.hint_asset_id='asset:'+'a'.repeat(64)
    if(selected.length===1)assert.equal(validateCall('glyph_compose',args),args)
    else assert.throws(()=>validateCall('glyph_compose',args))
  }
})
