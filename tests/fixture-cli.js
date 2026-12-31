/** Keyless local CLI double. Bytes are fixtures, not real font-generation claims. */
import { readFile,mkdir,writeFile,appendFile,access } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes,createHash } from 'node:crypto'

const source=JSON.parse(await readFile(new URL('../data/service-tools.json',import.meta.url),'utf8'))
let argv=process.argv.slice(2).filter(x=>x!=='--quiet')
if(argv[0]==='--profile')argv=argv.slice(2)
const [command,...args]=argv
// Python JSON preserves negative zero; JSON.stringify alone would erase the
// exact production value before our CLI/DSH boundary ever saw it.
const wireJson=value=>JSON.stringify(value,(_key,item)=>Object.is(item,-0)?'__fixture_negative_zero__':item)
  .replaceAll('"__fixture_negative_zero__"','-0.0')
const answer=value=>console.log(wireJson(value))
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlJAAAAAASUVORK5CYII=','base64')
const payloads={png:image,font:Buffer.from('OTTO-test-only-font'),mapping:Buffer.from('{"family":"test","glyphs":[]}'),text:Buffer.from('\ue000'),word:Buffer.from('test-only-docx'),zip:Buffer.from('test-only-latex')}
const assets=Object.fromEntries(Object.entries(payloads).map(([name,bytes])=>[name,{asset_id:'asset:'+sha(bytes),sha256:sha(bytes),path:'fixture.'+({png:'png',font:'otf',mapping:'json',text:'txt',word:'docx',zip:'zip'}[name])}]))
const program={schema:'guwenzi.template-program.v1',base:'ebag:s030-067',edits:[]}
const resultFor=tool=>{
  if(tool==='document_open')return {document_id:'d'+'a'.repeat(32),pages:100,source_sha256:'f'.repeat(64)}
  if(tool==='asset_import')return assets.png
  if(tool==='text_read')return {source_asset_id:assets.png.asset_id,layout:'page',writing_mode:'horizontal-tb',
    second_options:false,text:'𤪷<gw:ebag_s093-073><ids>⿱艹⿰日月</ids>',complete:true,lines:[],
    skipped_regions:[],machine_reading:true,reading_verified:false,model:{bundle_id:'fixture'}}
  if(tool==='page_prepare')return {page:32,page_asset:assets.png,source_size_px:[1,1],
    source_image_original:true,render_kind:'pdf_embedded_original',pixel_resampling:false,render_dpi:null,
    image_to_pdf_transform:[0.24,0,-0,0.24,0,0]}
  if(tool==='glyph_template_search')return {candidates:[{candidate_id:'c1',program,asset:assets.png,editable:true}],next_offset:null}
  if(tool==='glyph_template_inspect')return {program,nodes:[{node:'r4',asset:assets.png}],whole_asset:assets.png}
  if(tool==='glyph_compose')return {gwz_code:'gwz:test',asset:assets.png,print_font:{status:'ready',glyphs:[{codepoint:0xe000}],
    otf_asset:assets.font,ttf_asset:assets.font,mapping_asset:assets.mapping,text_asset:assets.text,word_sample_asset:assets.word,bundle_asset:assets.zip,
    visual_acceptance:{status:'not_checked'},deliverable_as_verified:false}}
  if(tool==='glyph_detect')return {candidate_count:1,source_size_px:[1,1],candidates:[{candidate_id:'c1',bbox_px:[0,0,1,1],asset:assets.png}],contact_sheets:[{contact_sheet_asset:assets.png}]}
  if(tool==='glyph_clean')return {source_asset:assets.png,asset:assets.png,cleaned_asset:assets.png,overlay_asset:assets.png,
    components:[{component_id:'c0001',bbox_px:[0,0,1,1],ink_pixels:1}],removed_components:[],
    removed_ink_pixels:0,cleanup_equivalence_verified:false,strokes_generated:false,automatic_component_removal:false}
  if(tool==='glyph_make_font')return {...resultFor('glyph_compose'),code:'gwz:sha256:'+'c'.repeat(64),
    source_font_recovered:false,search_index:{status:'ready'},source_asset:assets.png}
  return {ok:true,content_verified:false}
}
if(command==='tools')answer({ok:true,result:source})
else if(command==='doctor')answer({ok:true,result:{health:{status:'ok',protocol:source.protocol},ready:{status:'resources_present'}}})
else if(command==='upload'){
  const data=await readFile(args[0]);answer({ok:true,result:{input_key:'fixture/input.pdf',sha256:sha(data),bytes:data.length}})
}else if(command==='ocr'){
  const sourcePath=args[0],output=args[args.indexOf('--output')+1]
  await readFile(sourcePath);await mkdir(output,{recursive:true})
  const result={source_asset_id:'asset:'+'a'.repeat(64),layout:'lines',writing_mode:'vertical-rl',
    second_options:args.includes('--second-options'),text:'𤪷<gw:ebag_s093-073><ids>⿱艹⿰日月</ids>',
    complete:true,lines:[],skipped_regions:[],model:{bundle_id:'fixture'},
    machine_reading:true,reading_verified:false}
  await appendFile(join(process.cwd(),'.fixture-ocr-argv.jsonl'),JSON.stringify(args)+'\n')
  if(args.includes('--character-details'))Object.assign(result,{character_details:true,
    retrieval_threshold:args.includes('--retrieval-threshold')?Number(args[args.indexOf('--retrieval-threshold')+1]):null,
    top_k:args.includes('--top-k')?Number(args[args.indexOf('--top-k')+1]):8,
    characters:[{unit_id:'l1.u1',text:'𤪷',score:.2,bbox_px:[0,0,1,1],asset:assets.png,
      retrieval:{candidates:[{candidate_id:'c1',score:.8,asset:assets.png}]}}],
    detection:{source_asset_id:assets.png.asset_id,source_size_px:[1,1],candidate_count:1}})
  const envelope={ok:true,job_id:'j'+'a'.repeat(32),status:'complete',result}
  const text=join(output,'text.txt'),json=join(output,'result.json')
  await writeFile(text,result.text);await writeFile(json,JSON.stringify(envelope))
  answer({ok:true,result:{job_id:envelope.job_id,status:'complete',ok:true,files:{text,result:json}}})
}else if(command==='omni'){
  const output=args[args.indexOf('--output')+1]
  if(!args.includes('--resume')&&!args.includes('--asset-id'))await readFile(args[0])
  await mkdir(output,{recursive:true})
  const mode=args.includes('--mode')?args[args.indexOf('--mode')+1]:'fast'
  const result={source_asset_id:assets.png.asset_id,mode,mode_id:mode==='thorough'?'V2_Thorough_MaxSynergy_B3':'V2_Fast_CleanGated_B1',
    text:'山<ids>⿺电眉</ids>',raw_text:'山<ids>⿺电眉</ids>',complete:true,
    model:{repo:'OpenGlyph/OpenGlyph-Omni-2',revision:'64f8448f'},
    size_px:[100,100],coordinate_space:'oriented_page_pixels',exif_orientation:1,
    glyphs:[{text:'山',line_id:0,bbox_px:[10,10,40,40]},{text:'<ids>⿺电眉</ids>',line_id:0,bbox_px:[50,10,90,40]}],
    detections:[{bbox_px:[10,10,40,40],score:.99},{bbox_px:[50,10,90,40],score:.97}],
    alignment:{schema:'openglyph.context_alignment.v1',confidence:0.7,reader_to_detection:{'0':0,'1':1},
      pairs:[{slot:0,detection:0,confidence:0.98},{slot:1,detection:1,confidence:0.93}]},
    denoised_asset:assets.png,machine_reading:true,reading_verified:false}
  const envelope={ok:true,job_id:'j'+'b'.repeat(32),status:'complete',result}
  await writeFile(join(output,'text.txt'),result.text)
  await writeFile(join(output,'raw_text.txt'),result.raw_text)
  await writeFile(join(output,'denoised.png'),image)
  await writeFile(join(output,'result.json'),JSON.stringify(envelope))
  answer(envelope)
}else if(command==='agent'&&args[0]==='review'){
  const srcPath=args[1],output=args[args.indexOf('--output')+1]
  await readFile(srcPath)
  await mkdir(output,{recursive:true})
  const reviewFile=join(output,'review.json')
  const cropsFile=join(output,'crops.json')
  const hasImg=args.includes('--image')
  let localCrop=null
  if(hasImg){
    await mkdir(join(output,'local'),{recursive:true})
    await writeFile(join(output,'local','unit-00000.png'),image)
    localCrop={file:'local/unit-00000.png',sha256:sha(image),size_px:[1,1]}
  }
  const index={source_ref:'sha256:'+'a'.repeat(64),ocr_status:'complete',warnings:[],
    unit_count:2,matched_detection_count:2,unmatched_unit_count:0,reader_box_overlap_count:0,
    local_crop_count:hasImg?1:0,pending_crop_count:1,pending_search_count:0,
    units:[{source_ref:'sha256:'+'a'.repeat(64)+'#/glyphs/0',machine_reading:'山',review_reasons:['selected_for_review'],
      detection:{detection_index:0,mapping:'context_alignment',position_verified:false},...(localCrop?{local_crop:localCrop}:{})}]}
  await writeFile(reviewFile,JSON.stringify(index))
  await writeFile(cropsFile,JSON.stringify({items:[{asset_id:assets.png.asset_id,bbox_px:[10,10,40,40]}]}))
  answer({ok:true,result:{...index,files:{review:reviewFile,crops:cropsFile}}})
}else if(command==='setup-data'){
  answer({ok:true,result:{dest:'/tmp/typeset-v1',installed:true,verified:true}})
}else if(command==='typeset'){
  const srcPath=args[0],output=args[args.indexOf('--output')+1]
  await readFile(srcPath)
  await mkdir(output,{recursive:true})
  const html=join(output,'preview.html'),docx=join(output,'document.docx')
  await writeFile(html,'<!doctype html><p>ok</p>')
  await writeFile(docx,payloads.word)
  answer({ok:true,result:{output,files:{html,docx},unresolved_markers:[]}})
}else if(command==='lexicon'){
  const action=args[0]
  if(action==='status'){
    answer({ok:true,result:{available:true,counts:{character_heads:897,character_readings:950,literature:1168,rhymes:56,initials:332}}})
  }else if(action==='head'){
    answer({ok:true,result:{id:802001,display:args[1]||'簠',rhyme:'-a魚',initial:'PA',readings:[{rhyme:'-a魚',initial:'PA',note:''}],references:[{literature_id:1655328,title:'䀇、簠考辨',author:'高明',year:'1982'}]}})
  }else if(action==='lit'){
    answer({ok:true,result:{items:[{id:1658383,title:'重論殷墟卜辭所謂“㲹”字',author:'陳劍',year:'2025'}],total:1,page:1,total_pages:1}})
  }else{
    answer({ok:true,result:{query:args[1]||'',heads:{items:[{id:802001,display:'簠',rhyme:'-a魚',initial:'PA',ref_count:5}],total:1},literature:{items:[],total:0}}})
  }
}else if(command==='call'){
  let stdin='';for await(const chunk of process.stdin)stdin+=chunk
  const arguments_=JSON.parse(stdin)
  const id='j'+randomBytes(16).toString('hex')
  await mkdir(join(process.cwd(),'.fixture-jobs'),{recursive:true})
  const envelope={ok:true,job_id:id,status:'complete',request:{name:args[0],arguments:arguments_},result:resultFor(args[0])}
  await writeFile(join(process.cwd(),'.fixture-jobs',id+'.json'),wireJson(envelope))
  await appendFile(join(process.cwd(),'.fixture-posts.jsonl'),JSON.stringify({job_id:id,tool:args[0],arguments:arguments_})+'\n')
  answer({ok:true,result:{job_id:id,status:'queued',receipt:'local-cli-receipt'}})
}else if(command==='status'){
  const pause=await access(join(process.cwd(),'.fixture-pause')).then(()=>true,()=>false)
  if(pause)await new Promise(resolve=>setTimeout(resolve,60_000))
  if(args[0]==='j'+'0'.repeat(32))answer({ok:true,result:{job_id:args[0],status:'running'}})
  else answer(JSON.parse(await readFile(join(process.cwd(),'.fixture-jobs',args[0]+'.json'),'utf8')))
}else if(command==='asset'){
  const ref=args[0],index=args.indexOf('--output');const path=args[index+1]
  const key=Object.keys(payloads).find(k=>assets[k].asset_id===ref)
  if(!key)throw new Error('unknown fixture asset')
  const data=args.includes('--view')?image:payloads[key]
  await writeFile(path,data)
  answer({ok:true,result:{path,sha256:sha(data),bytes:data.length,view:args.includes('--view')}})
}else throw new Error('unhandled fixture CLI command '+command)
