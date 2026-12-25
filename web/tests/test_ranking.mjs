import assert from "node:assert/strict";
import {rankSelected,rankAcrossFunctions} from "../public/frontend-ranking.mjs";
const make=(id,vs)=>({metadata:{manifest_id:"test",suite:"cec2017",dimension:30,pop_size:60,group_id:id},
 rows:Object.entries(vs).map(([algorithm_id,value])=>({algorithm_id,algorithm_name:algorithm_id,
 rank_eligible:value!==null,complete:value!==null,constructor_status:value===null?"unsupported":"supported",
 observed_runs:value===null?0:51,fitness:value===null?null:{mean:value,median:value},rank_mean:99}))});
const f1=make("f1",{A:1,B:2,C:2,D:null});
const r=rankSelected(f1,["B","C","D"]);
assert.deepEqual(r.rows.map(x=>x.custom_rank),[1.5,1.5]);
assert.equal(r.excluded[0].reason,"unsupported_population");
const f2=make("f2",{A:3,B:2,C:1});
const f3=make("f3",{A:1,B:null,C:1});
const q=rankAcrossFunctions([f1,f2,f3],["A","B"]);
assert.deepEqual(q.used_groups,["f1","f2"]);
assert.equal(q.excluded_groups[0].group_id,"f3");
assert.deepEqual(q.rows.map(x=>x.average_rank),[1.5,1.5]);
assert.equal(rankAcrossFunctions([f1],["D","A"]).rows.length,0);
assert.throws(()=>rankAcrossFunctions([f1,{...f2,metadata:{...f2.metadata,pop_size:100}}],["A","B"]));
console.log("Dynamic ranking, exact ties, missing blocks, cohort and protocol validation: PASS");
