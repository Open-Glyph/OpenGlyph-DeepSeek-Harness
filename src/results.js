/** Compact, explicitly paged observations; original results stay in receipts. */
const fields = ['document_id','page','pages','source_sha256','source_asset_id','source_size_px','coordinate_space',
  'route','page_asset','asset','search_id','binding_id','gwz_code','code','glyph_ref','program','inspected_node',
  'source_image_original','render_kind','render_dpi','pixel_resampling','source_pdf_sha256',
  'image_to_pdf_transform','pdf_page_size_pt','native_text_asset','coordinate_note',
  'preprocessing','bbox_px','roi_bbox_px','candidate_count','total_candidates','next_offset','diagnostics',
  'recognition_status','content_verified','all_ok','batch','writing_mode','reading_order_verified',
  'text','complete','layout','second_options','machine_reading','reading_verified','skipped_regions','model',
  'character_details','retrieval_threshold','top_k','confidence_calibrated','automatic_text_replacement',
  'threshold','removed_components','removed_ink_pixels','cleanup_equivalence_verified','strokes_generated',
  'automatic_component_removal','source_font_recovered','source_equivalence_verified','search_index',
  'cleaned_asset','mask_asset']

export function summary(result, offset, size) {
  const value = Object.fromEntries(fields.filter(k => k in result).map(k => [k,result[k]]))
  const pagination = {}
  for (const key of ['candidates','nodes','blocks','items','regions','lines','characters','components']) {
    if (!Array.isArray(result[key])) continue
    value[key] = result[key].slice(offset,offset+size)
    pagination[key] = { total:result[key].length, offset, next_offset:offset+size<result[key].length?offset+size:null }
  }
  if(result.detection)value.detection=Object.fromEntries(['source_asset_id','source_size_px','candidate_count']
    .filter(key=>key in result.detection).map(key=>[key,result.detection[key]]))
  if (result.print_font) {
    value.print_font = { ...result.print_font }
    if (result.print_font.glyphs) {
      value.print_font.glyphs=result.print_font.glyphs.slice(offset,offset+size)
      pagination.font_glyphs={total:result.print_font.glyphs.length,offset,next_offset:offset+size<result.print_font.glyphs.length?offset+size:null}
    }
  }
  if (Object.keys(pagination).length) value.pagination=pagination
  return value
}

/** Select existing image assets, retaining every remaining reference for later pages. */
export function previewRefs(result) {
  const refs=[]
  const add=(record,label)=>{
    if(record?.asset_id && !refs.some(r=>r.asset.asset_id===record.asset_id)) refs.push({asset:record,label})
  }
  for(const key of ['page_asset','context_asset','whole_asset','contact_sheet_asset','overlay_asset','render_asset','difference_asset','source_asset','cleaned_asset','mask_asset','asset']) add(result[key],key)
  for(const [index,row] of (result.contact_sheets||[]).entries()) add(row.contact_sheet_asset,'候选图页 '+(index+1))
  if(!refs.some(r=>r.label.includes('sheet')||r.label.startsWith('候选图页'))) {
    for(const row of result.candidates||[]) add(row.asset,row.candidate_id||row.glyph_name||'候选')
    for(const row of result.nodes||[]) add(row.asset,row.node)
  }
  if(result.print_font) add(result.print_font.preview_asset,'排印字体预览（尚待原图核验）')
  const proof=result.print_font?.visual_acceptance
  for(const key of ['source_asset','render_asset','difference_asset'])add(proof?.[key],'实际字体核对 '+key)
  return refs.filter(({asset})=>!asset.path || /\.(png|jpe?g|webp|gif|tiff?|bmp|pgm)$/i.test(asset.path))
}

/** Pure renderer: canonical structured values and durable attachments remain distinct. */
export function render(_args,value) {
  const {images=[],result: _full,...visible}=value
  return [{type:'text',text:JSON.stringify({...visible,image_descriptions:images.map((image,index)=>({index:index+1,label:image.label,asset_id:image.asset_id}))})},
    ...images.map(image=>({type:'image',attachment:image.attachment}))]
}
