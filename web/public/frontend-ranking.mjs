/** Dynamic, deterministic project ranking (not official competition scoring).
 * Pass module-qualified algorithm IDs from the manifest and summary JSON files.
 * Aggregate rankings use complete common blocks for the selected cohort.
 */
function averageRanks(values) {
  const sorted = values.map((value, i) => ({value, i}))
    .sort((a,b) => a.value-b.value || a.i-b.i);
  const out = Array(values.length);
  for (let i=0; i<sorted.length;) {
    let j=i+1;
    while(j<sorted.length && sorted[j].value===sorted[i].value) j++;
    const rank=(i+1+j)/2;
    for(let k=i;k<j;k++) out[sorted[k].i]=rank;
    i=j;
  }
  return out;
}

function uniqueIds(ids) {
  if(!Array.isArray(ids) || !ids.length || ids.some(x=>typeof x!=="string"))
    throw new Error("Select at least one valid algorithm_id");
  return [...new Set(ids)];
}
function validateMetric(metric) {
  if(!["mean","median","best","worst"].includes(metric))
    throw new Error("metric must be mean, median, best or worst");
}
function getRowMap(summary) {
  if(!summary?.metadata || !Array.isArray(summary.rows)) throw new Error("Invalid summary");
  return new Map(summary.rows.map(r=>[r.algorithm_id,r]));
}
function eligible(row, metric) {
  return row?.rank_eligible===true &&
    typeof row.fitness?.[metric]==="number" && Number.isFinite(row.fitness[metric]);
}
function exclusion(row) {
  if(!row) return "not_in_summary";
  if(row.constructor_status==="unsupported") return "unsupported_population";
  if(row.observed_runs===0) return "not_started";
  if(!row.complete) return "incomplete_or_failed_runs";
  return "not_rank_eligible";
}

/** Rank selected algorithms on ONE function / dimension / population. */
export function rankSelected(summary, algorithmIds, metric="mean") {
  validateMetric(metric);
  const ids=uniqueIds(algorithmIds);
  const source=getRowMap(summary);
  const excluded=ids.filter(id=>!eligible(source.get(id),metric))
    .map(algorithm_id=>({algorithm_id, reason:exclusion(source.get(algorithm_id))}));
  const rows=ids.filter(id=>eligible(source.get(id),metric))
    .map(algorithm_id=>{
      const r=source.get(algorithm_id);
      return {algorithm_id, algorithm_name:r.algorithm_name,
        score:r.fitness[metric], global_rank:metric==="mean"?r.rank_mean:metric==="median"?r.rank_median:null};
    });
  const ranks=averageRanks(rows.map(r=>r.score));
  rows.forEach((r,i)=>r.custom_rank=ranks[i]);
  rows.sort((a,b)=>a.custom_rank-b.custom_rank || a.algorithm_id.localeCompare(b.algorithm_id));
  return {metric, group_id:summary.metadata.group_id, rows, excluded};
}

/**
 * Average of per-function ranks across a deliberately selected set of functions.
 * Missing/null/incomplete algorithm results exclude the ENTIRE function block.
 * Denominator is the same for every selected algorithm; do not silently drop one
 * algorithm or reuse cached global ranks. Empty common blocks return no ranking.
 */
export function rankAcrossFunctions(summaries, algorithmIds, metric="mean") {
  validateMetric(metric);
  const ids=uniqueIds(algorithmIds);
  if(!Array.isArray(summaries)||!summaries.length) return {rows:[],used_groups:[],excluded_groups:[],metric};
  const first=summaries[0].metadata;
  const keys=["release_id","manifest_id","suite","dimension","pop_size"];
  const used_groups=[],excluded_groups=[],seen=new Set(),perId=ids.map(()=>[]);
  for(const s of summaries) {
    const source=getRowMap(s);
    const m=s.metadata;
    if(keys.some(k=>m[k]!==first[k])) throw new Error("Cannot mix release/manifest/suite/dimension/population in this ranking");
    if(seen.has(m.group_id)) throw new Error("Duplicate function block");
    seen.add(m.group_id);
    const missing=ids.filter(id=>!eligible(source.get(id),metric))
      .map(algorithm_id=>({algorithm_id,reason:exclusion(source.get(algorithm_id))}));
    if(missing.length) { excluded_groups.push({group_id:m.group_id,missing}); continue; }
    const ranks=averageRanks(ids.map(id=>source.get(id).fitness[metric]));
    ranks.forEach((rank,i)=>perId[i].push(rank));
    used_groups.push(m.group_id);
  }
  const rows=used_groups.length?ids.map((algorithm_id,i)=>({algorithm_id,
    average_rank:perId[i].reduce((a,b)=>a+b,0)/used_groups.length,n_cases:used_groups.length})):[];
  const ranks=averageRanks(rows.map(r=>r.average_rank));
  rows.forEach((r,i)=>r.custom_rank=ranks[i]);
  rows.sort((a,b)=>a.custom_rank-b.custom_rank || a.algorithm_id.localeCompare(b.algorithm_id));
  return {metric,rows,used_groups,excluded_groups};
}
