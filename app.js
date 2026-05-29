import * as duckdb from './vendor/duckdb.mjs';
const echarts = window.echarts; // full UMD build, vendored locally (see vendor/echarts.min.js)

/* ---------- enum label maps (OpenRTB) ---------- */
const MAP = {
  deviceType:{1:'Mobile/Tablet',2:'PC',3:'Connected TV',4:'Phone',5:'Tablet',6:'Connected Device',7:'Set-top Box'},
  connectionType:{0:'Unknown',1:'Ethernet',2:'WIFI',3:'Cellular',4:'2G',5:'3G',6:'4G',7:'5G'},
  isApp:{0:'Web',1:'App'},
};
const labelFor=(dim,v)=>{ const m=MAP[dim]; if(m && m[v]!=null) return `${m[v]} (${v})`; return (v===''||v==null)?'(none)':String(v); };

/* ---------- metric registry ----------
   each: sql aggregate expr, needs[] base cols, fmt, and good=higher|lower for coloring */
const SUM=c=>`COALESCE(SUM(TRY_CAST(${c} AS DOUBLE)),0)`;
const RATIO=(n,d)=>`CASE WHEN SUM(TRY_CAST(${d} AS DOUBLE))=0 THEN NULL ELSE SUM(TRY_CAST(${n} AS DOUBLE))/SUM(TRY_CAST(${d} AS DOUBLE)) END`;
const PER_M=(n,d)=>`CASE WHEN SUM(TRY_CAST(${d} AS DOUBLE))=0 THEN NULL ELSE SUM(TRY_CAST(${n} AS DOUBLE))/SUM(TRY_CAST(${d} AS DOUBLE))*1000 END`;

const METRICS={
  records:{label:'Records',expr:'COUNT(*)',needs:[],fmt:'int'},
  requests:{label:'Requests',expr:SUM('requests'),needs:['requests'],fmt:'int'},
  bids:{label:'Bids',expr:SUM('bids'),needs:['bids'],fmt:'int'},
  wins:{label:'Wins',expr:SUM('wins'),needs:['wins'],fmt:'int'},
  impressions:{label:'Impressions',expr:SUM('impressions'),needs:['impressions'],fmt:'int'},
  clicks:{label:'Clicks',expr:SUM('clicks'),needs:['clicks'],fmt:'int'},
  conversions:{label:'Conversions',expr:SUM('conversions'),needs:['conversions'],fmt:'int'},
  backfills:{label:'Backfills',expr:SUM('backfills'),needs:['backfills'],fmt:'int'},
  winRate:{label:'Win Rate',expr:RATIO('wins','bids'),needs:['wins','bids'],fmt:'pct',good:'high'},
  renderRate:{label:'Render Rate',expr:RATIO('impressions','wins'),needs:['impressions','wins'],fmt:'pct',good:'high'},
  ctr:{label:'CTR',expr:RATIO('clicks','impressions'),needs:['clicks','impressions'],fmt:'pct',good:'high'},
  cvr:{label:'CVR',expr:RATIO('conversions','clicks'),needs:['conversions','clicks'],fmt:'pct',good:'high'},
  fillRate:{label:'Fill (impr/bid)',expr:RATIO('impressions','bids'),needs:['impressions','bids'],fmt:'pct',good:'high'},
  sspSpend:{label:'SSP Spend',expr:SUM('sspSpend'),needs:['sspSpend'],fmt:'money'},
  dspSpend:{label:'DSP Spend',expr:SUM('dspSpend'),needs:['dspSpend'],fmt:'money'},
  margin:{label:'Margin (dsp−ssp)',expr:`(${SUM('dspSpend')}-${SUM('sspSpend')})`,needs:['dspSpend','sspSpend'],fmt:'money',good:'high'},
  ecpmSsp:{label:'eCPM (ssp)',expr:PER_M('sspSpend','impressions'),needs:['sspSpend','impressions'],fmt:'money'},
  ecpmDsp:{label:'eCPM (dsp)',expr:PER_M('dspSpend','impressions'),needs:['dspSpend','impressions'],fmt:'money'},
  uniqIfa:{label:'Unique Devices',expr:'COUNT(DISTINCT NULLIF(ifa,\'\'))',needs:['ifa'],fmt:'int'},
  uniqIp:{label:'Unique IPs',expr:'COUNT(DISTINCT NULLIF(ip,\'\'))',needs:['ip'],fmt:'int'},
};

/* ---------- dimension registry ---------- */
const DIMS={
  YMD:{label:'Date',col:'YMD',needs:['YMD']},
  YMDH:{label:'Hour',col:'YMDH',needs:['YMDH']},
  sspId:{label:'SSP',col:'sspId',needs:['sspId']},
  dspId:{label:'DSP',col:'dspId',needs:['dspId']},
  campaignId:{label:'Campaign',col:'campaignId',needs:['campaignId']},
  creativeId:{label:'Creative',col:'creativeId',needs:['creativeId']},
  advertiserId:{label:'Advertiser',col:'advertiserId',needs:['advertiserId']},
  siteAppName:{label:'App / Site',col:'siteAppName',needs:['siteAppName']},
  publisherId:{label:'Publisher',col:'publisherId',needs:['publisherId']},
  placementId:{label:'Placement',col:'placementId',needs:['placementId']},
  country:{label:'Country',col:'country',needs:['country']},
  region:{label:'Region',col:'region',needs:['region']},
  city:{label:'City',col:'city',needs:['city']},
  deviceType:{label:'Device Type',col:'deviceType',needs:['deviceType'],map:'deviceType'},
  connectionType:{label:'Connection',col:'connectionType',needs:['connectionType'],map:'connectionType'},
  isApp:{label:'App/Web',col:'isApp',needs:['isApp'],map:'isApp'},
  os:{label:'OS',col:'os',needs:['os']},
  osv:{label:'OS Version',col:'osv',needs:['osv']},
  make:{label:'Make',col:'make',needs:['make']},
  model:{label:'Model',col:'model',needs:['model']},
  language:{label:'Language',col:'language',needs:['language']},
  carrier:{label:'Carrier',col:'carrier',needs:['carrier']},
  browser:{label:'Browser',col:'browser',needs:['browser']},
  size:{label:'Ad Size',expr:`(CAST(width AS VARCHAR)||'x'||CAST(height AS VARCHAR))`,needs:['width','height']},
  sspDealId:{label:'SSP Deal',col:'sspDealId',needs:['sspDealId']},
  dspDealId:{label:'DSP Deal',col:'dspDealId',needs:['dspDealId']},
  adomain:{label:'Adomain',col:'adomain',needs:['adomain']},
  requestType:{label:'Request Type',col:'requestType',needs:['requestType']},
  trafficType:{label:'Traffic Type',col:'trafficType',needs:['trafficType']},
};
const dimExpr=k=>DIMS[k].expr||DIMS[k].col;

/* ---------- formatting ---------- */
const fmtInt=v=>v==null?'—':Math.round(v).toLocaleString();
const fmtPct=v=>v==null?'—':(v*100).toFixed(2)+'%';
const fmtMoney=v=>v==null?'—':'$'+Number(v).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:4});
const fmt=(key,v)=>{const f=METRICS[key]?.fmt; return f==='pct'?fmtPct(v):f==='money'?fmtMoney(v):fmtInt(v);};

/* ---------- DuckDB ---------- */
let db, conn, COLS=new Set();
async function initDB(){
  // all assets served from our own origin (no third-party CDN touches the data)
  const base=new URL('vendor/',document.baseURI).href;
  const MANUAL_BUNDLES={
    eh: { mainModule: base+'duckdb-eh.wasm',  mainWorker: base+'duckdb-browser-eh.worker.js' },
    mvp:{ mainModule: base+'duckdb-mvp.wasm', mainWorker: base+'duckdb-browser-mvp.worker.js' },
  };
  const bundle=await duckdb.selectBundle(MANUAL_BUNDLES);
  // blob worker shim that pulls our same-origin worker script
  const workerUrl=URL.createObjectURL(new Blob([`importScripts("${bundle.mainWorker}");`],{type:'text/javascript'}));
  const worker=new Worker(workerUrl);
  db=new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(),worker);
  await db.instantiate(bundle.mainModule,bundle.pthreadWorker);
  URL.revokeObjectURL(workerUrl);
  conn=await db.connect();
}
async function q(sql){
  const res=await conn.query(sql);
  return res.toArray().map(r=>{const o=r.toJSON();
    for(const k in o){const v=o[k]; if(typeof v==='bigint') o[k]=Number(v);} return o;});
}
function setStatus(t,cls){const s=document.getElementById('status'); s.textContent=t; s.className=cls||'';}

async function loadBuffer(buf, name){
  setStatus('parsing '+name+' …');
  await db.registerFileBuffer('data.csv', new Uint8Array(buf));
  await conn.query('DROP TABLE IF EXISTS t');
  await conn.query(`CREATE TABLE t AS SELECT * FROM read_csv_auto('data.csv', header=true, sample_size=-1, all_varchar=true)`);
  const info=await q('PRAGMA table_info(t)');
  COLS=new Set(info.map(r=>r.name));
  const n=(await q('SELECT COUNT(*) c FROM t'))[0].c;
  document.getElementById('rowinfo').textContent=`${n.toLocaleString()} rows · ${COLS.size} columns`;
  setStatus(name+' loaded','ok');
  buildUI();
  await refreshAll();
}

/* ---------- availability ---------- */
const have=needs=>needs.every(c=>COLS.has(c));
const availMetrics=()=>Object.keys(METRICS).filter(k=>have(METRICS[k].needs));
const availDims=()=>Object.keys(DIMS).filter(k=>have(DIMS[k].needs));

/* ---------- filter state ---------- */
const filters={}; // dimKey -> Set(rawValues)
let dateCol=null;
function whereClause(){
  const parts=[];
  if(dateCol){
    const f=document.getElementById('dateFrom').value, t=document.getElementById('dateTo').value;
    if(f) parts.push(`${dateCol} >= '${f}'`);
    if(t) parts.push(`${dateCol} <= '${t} 23:59:59'`);
  }
  for(const [dim,set] of Object.entries(filters)){
    if(!set.size) continue;
    const vals=[...set].map(v=>`'${String(v).replace(/'/g,"''")}'`).join(',');
    parts.push(`${dimExpr(dim)} IN (${vals})`);
  }
  return parts.length?('WHERE '+parts.join(' AND ')):'';
}

/* ---------- UI build ---------- */
function opt(v,l){const o=document.createElement('option');o.value=v;o.textContent=l;return o;}
function fillMetricSelect(el,sel){el.innerHTML='';availMetrics().forEach(k=>el.appendChild(opt(k,METRICS[k].label)));if(sel&&availMetrics().includes(sel))el.value=sel;}
function fillDimSelect(el,sel,extra){el.innerHTML='';(extra||[]).forEach(([v,l])=>el.appendChild(opt(v,l)));availDims().forEach(k=>el.appendChild(opt(k,DIMS[k].label)));if(sel&&availDims().includes(sel))el.value=sel;}

let charts={};
function chart(id){if(!charts[id]){charts[id]=echarts.init(document.getElementById(id),'dark',{renderer:'canvas'});} return charts[id];}
window.addEventListener('resize',()=>Object.values(charts).forEach(c=>c.resize()));

function pick(list,prefs){for(const p of prefs)if(list.includes(p))return p;return list[0];}

function buildUI(){
  const dims=availDims(), mets=availMetrics();
  // date defaults
  dateCol = COLS.has('YMD')?'YMD':(COLS.has('YMDH')?'YMDH':null);
  if(dateCol){
    q(`SELECT MIN(${dateCol}) lo, MAX(${dateCol}) hi FROM t`).then(r=>{
      const lo=String(r[0].lo||'').slice(0,10), hi=String(r[0].hi||'').slice(0,10);
      document.getElementById('dateFrom').value=lo; document.getElementById('dateTo').value=hi;
    });
  }
  // add-filter dropdown
  const af=document.getElementById('addFilterDim');
  af.innerHTML=''; af.appendChild(opt('','+ dimension…'));
  dims.forEach(k=>af.appendChild(opt(k,DIMS[k].label)));

  fillMetricSelect(document.getElementById('tsMetric'),pick(mets,['bids','impressions','wins']));
  fillDimSelect(document.getElementById('tsSplit'),'',[['','no split']]);
  fillDimSelect(document.getElementById('mxRow'),pick(dims,['region','siteAppName','country']));
  fillDimSelect(document.getElementById('mxCol'),pick(dims,['deviceType','connectionType','os']));
  fillMetricSelect(document.getElementById('mxMetric'),pick(mets,['winRate','ctr','bids']));
  fillDimSelect(document.getElementById('qDim'),pick(dims,['siteAppName','carrier','model']));
  fillMetricSelect(document.getElementById('qX'),pick(mets,['bids','impressions']));
  fillMetricSelect(document.getElementById('qY'),pick(mets,['winRate','ctr']));
  fillMetricSelect(document.getElementById('qSize'),pick(mets,['sspSpend','impressions','wins']));
  fillDimSelect(document.getElementById('lbDim'),pick(dims,['siteAppName','region','carrier']));
  fillPivotControls();
}

/* ---------- renderers ---------- */
const KPI_KEYS=['bids','wins','impressions','clicks','conversions','winRate','renderRate','ctr','sspSpend','dspSpend','margin','ecpmSsp','uniqIfa'];
async function renderKPIs(){
  const keys=KPI_KEYS.filter(k=>availMetrics().includes(k));
  const sel=keys.map(k=>`${METRICS[k].expr} AS ${k}`).join(', ');
  const r=(await q(`SELECT ${sel} FROM t ${whereClause()}`))[0]||{};
  const el=document.getElementById('kpis'); el.innerHTML='';
  for(const k of keys){
    const d=document.createElement('div');d.className='kpi';
    const val=fmt(k,r[k]);
    d.innerHTML=`<div class="k">${METRICS[k].label}</div><div class="v${val.length>9?' small':''}">${val}</div>`;
    el.appendChild(d);
  }
}

async function renderFunnel(){
  const stages=[['bids','Bids'],['wins','Wins'],['impressions','Impressions'],['clicks','Clicks'],['conversions','Conversions']]
    .filter(([k])=>availMetrics().includes(k));
  const sel=stages.map(([k])=>`${METRICS[k].expr} AS ${k}`).join(', ');
  const r=(await q(`SELECT ${sel} FROM t ${whereClause()}`))[0]||{};
  let data=stages.map(([k,l])=>({name:l,value:r[k]||0,raw:r[k]||0}));
  // trim leading zero stages
  while(data.length>2 && data[0].value===0) data.shift();
  const max=data[0]?.value||1;
  chart('funnel').setOption({
    tooltip:{trigger:'item',formatter:p=>{
      const prev=data[p.dataIndex-1]; const conv=prev&&prev.raw?(p.data.raw/prev.raw*100).toFixed(1)+'% of prev':'';
      return `${p.name}<br/><b>${fmtInt(p.data.raw)}</b> ${conv?'· '+conv:''}`;}},
    series:[{type:'funnel',min:0,max,minSize:'14%',gap:2,sort:'none',
      label:{formatter:p=>`${p.name}  ${fmtInt(p.data.raw)}`,color:'#e6edf3'},
      data:data.map(d=>({name:d.name,value:Math.max(d.value,max*0.02),raw:d.raw})),
      color:['#0d3b66','#1d7874','#3fb950','#d29922','#f85149']}]
  },true);
}

async function renderTrend(){
  if(!dateCol) return;
  const m=document.getElementById('tsMetric').value;
  const split=document.getElementById('tsSplit').value;
  const tcol=COLS.has('YMDH')?'YMDH':dateCol;
  if(split){
    // top 6 split values by bids
    const topRows=await q(`SELECT ${dimExpr(split)} AS d, SUM(TRY_CAST(bids AS DOUBLE)) v FROM t ${whereClause()} GROUP BY 1 ORDER BY v DESC NULLS LAST LIMIT 6`).catch(()=>[]);
    const rows=await q(`SELECT ${tcol} AS t, ${dimExpr(split)} AS d, ${METRICS[m].expr} AS v FROM t ${whereClause()} GROUP BY 1,2 ORDER BY 1`);
    const times=[...new Set(rows.map(r=>String(r.t)))].sort();
    const series=topRows.map(tr=>{
      const dv=tr.d; const byT=Object.fromEntries(rows.filter(r=>r.d===dv).map(r=>[String(r.t),r.v]));
      return {name:labelFor(split,dv),type:'line',smooth:true,showSymbol:false,data:times.map(t=>byT[t]??null)};
    });
    chart('trend').setOption({tooltip:{trigger:'axis'},legend:{top:0,textStyle:{color:'#8b949e'},type:'scroll'},
      grid:{left:55,right:15,top:30,bottom:40},xAxis:{type:'category',data:times.map(t=>t.slice(5,16))},
      yAxis:{type:'value'},series},true);
  }else{
    const rows=await q(`SELECT ${tcol} AS t, ${METRICS[m].expr} AS v FROM t ${whereClause()} GROUP BY 1 ORDER BY 1`);
    chart('trend').setOption({tooltip:{trigger:'axis',formatter:p=>`${p[0].axisValue}<br/><b>${fmt(m,p[0].data)}</b>`},
      grid:{left:55,right:15,top:20,bottom:40},xAxis:{type:'category',data:rows.map(r=>String(r.t).slice(5,16))},
      yAxis:{type:'value'},series:[{type:'line',smooth:true,areaStyle:{opacity:.15},showSymbol:false,
        data:rows.map(r=>r.v),color:'#58a6ff'}]},true);
  }
}

async function renderMatrix(){
  const rd=document.getElementById('mxRow').value, cd=document.getElementById('mxCol').value, m=document.getElementById('mxMetric').value;
  if(rd===cd){chart('matrix').setOption({title:{text:'pick two different dimensions',left:'center',top:'middle',textStyle:{color:'#8b949e',fontSize:13}}},true);return;}
  const N=20;
  const w=whereClause();
  const rTop=await q(`SELECT ${dimExpr(rd)} AS d FROM t ${w} GROUP BY 1 ORDER BY SUM(TRY_CAST(bids AS DOUBLE)) DESC NULLS LAST LIMIT ${N}`);
  const cTop=await q(`SELECT ${dimExpr(cd)} AS d FROM t ${w} GROUP BY 1 ORDER BY SUM(TRY_CAST(bids AS DOUBLE)) DESC NULLS LAST LIMIT ${N}`);
  const rVals=rTop.map(x=>x.d), cVals=cTop.map(x=>x.d);
  const rows=await q(`SELECT ${dimExpr(rd)} AS r, ${dimExpr(cd)} AS c, ${METRICS[m].expr} AS v FROM t ${w} GROUP BY 1,2`);
  const idx=(arr,v)=>arr.findIndex(x=>String(x)===String(v));
  const data=[]; let lo=Infinity,hi=-Infinity;
  for(const row of rows){const ri=idx(rVals,row.r),ci=idx(cVals,row.c);if(ri<0||ci<0||row.v==null)continue;
    data.push([ci,ri,row.v]); lo=Math.min(lo,row.v); hi=Math.max(hi,row.v);}
  if(!isFinite(lo)){lo=0;hi=1;}
  const isPct=METRICS[m].fmt==='pct';
  chart('matrix').setOption({
    tooltip:{position:'top',formatter:p=>`${DIMS[rd].label}: <b>${labelFor(rd,rVals[p.value[1]])}</b><br/>${DIMS[cd].label}: <b>${labelFor(cd,cVals[p.value[0]])}</b><br/>${METRICS[m].label}: <b>${fmt(m,p.value[2])}</b>`},
    grid:{left:170,right:20,top:10,bottom:90},
    xAxis:{type:'category',data:cVals.map(v=>labelFor(cd,v)),axisLabel:{rotate:40,color:'#8b949e',interval:0,formatter:v=>v.length>16?v.slice(0,15)+'…':v}},
    yAxis:{type:'category',data:rVals.map(v=>labelFor(rd,v)),axisLabel:{color:'#8b949e',formatter:v=>v.length>22?v.slice(0,21)+'…':v}},
    visualMap:{min:lo,max:hi,calculable:true,orient:'horizontal',left:'center',bottom:10,
      inRange:{color:['#0d1b2a','#0d3b66','#1d7874','#3fb950']},textStyle:{color:'#8b949e'},
      formatter:v=>isPct?(v*100).toFixed(1)+'%':fmtInt(v)},
    series:[{type:'heatmap',data,label:{show:true,color:'#cdd9e5',fontSize:9,
      formatter:p=>{const v=p.value[2];return v==null?'':isPct?(v*100).toFixed(0)+'%':(v>=1000?(v/1000).toFixed(1)+'k':fmtInt(v));}},
      emphasis:{itemStyle:{borderColor:'#fff',borderWidth:1}}}]
  },true);
  chart('matrix').off('click');
  chart('matrix').on('click',p=>{
    addFilter(rd,String(rVals[p.value[1]])); addFilter(cd,String(cVals[p.value[0]]));
  });
}

async function renderQuadrant(){
  const dim=document.getElementById('qDim').value;
  const mx=document.getElementById('qX').value, my=document.getElementById('qY').value, ms=document.getElementById('qSize').value;
  const rows=await q(`SELECT ${dimExpr(dim)} AS d, ${METRICS[mx].expr} AS x, ${METRICS[my].expr} AS y, ${METRICS[ms].expr} AS s, ${SUM('bids')} AS b
    FROM t ${whereClause()} GROUP BY 1 ORDER BY b DESC NULLS LAST LIMIT 120`);
  const valid=rows.filter(r=>r.x!=null&&r.y!=null);
  const maxS=Math.max(1,...valid.map(r=>r.s||0));
  const medX=median(valid.map(r=>r.x)), medY=median(valid.map(r=>r.y));
  const data=valid.map(r=>({name:labelFor(dim,r.d),value:[r.x,r.y,r.s||0,r.d]}));
  chart('quadrant').setOption({
    tooltip:{formatter:p=>`<b>${p.data.name}</b><br/>${METRICS[mx].label}: ${fmt(mx,p.value[0])}<br/>${METRICS[my].label}: ${fmt(my,p.value[1])}<br/>${METRICS[ms].label}: ${fmt(ms,p.value[2])}`},
    grid:{left:60,right:25,top:20,bottom:50},
    xAxis:{name:METRICS[mx].label,nameLocation:'middle',nameGap:30,type:'value',scale:true,axisLabel:{color:'#8b949e',formatter:v=>v>=1000?(v/1000)+'k':v}},
    yAxis:{name:METRICS[my].label,type:'value',scale:true,axisLabel:{color:'#8b949e',formatter:v=>METRICS[my].fmt==='pct'?(v*100).toFixed(0)+'%':v}},
    series:[{type:'scatter',data,symbolSize:v=>8+34*Math.sqrt((v[2]||0)/maxS),
      itemStyle:{color:'#58a6ff',opacity:.7,borderColor:'#0d1117'},
      markLine:{silent:true,symbol:'none',lineStyle:{type:'dashed',color:'#444'},
        data:[{xAxis:medX},{yAxis:medY}]},
      label:{show:true,formatter:p=>p.data.value[2]>maxS*0.35?p.data.name.slice(0,14):'',position:'top',color:'#8b949e',fontSize:9}}]
  },true);
  chart('quadrant').off('click');
  chart('quadrant').on('click',p=>addFilter(dim,String(p.data.value[3])));
}
function median(a){a=a.filter(x=>x!=null).slice().sort((p,q)=>p-q);if(!a.length)return 0;const m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2;}

/* ---------- leaderboard ---------- */
let lbState={key:null,sort:'bids',asc:false};
const LB_METRICS=['bids','wins','impressions','clicks','winRate','renderRate','ctr','sspSpend','dspSpend','margin','ecpmSsp'];
async function renderLeaderboard(){
  const dim=document.getElementById('lbDim').value;
  const lim=document.getElementById('lbLimit').value;
  const cols=LB_METRICS.filter(k=>availMetrics().includes(k));
  if(!cols.includes(lbState.sort)) lbState.sort=cols[0];
  const sel=cols.map(k=>`${METRICS[k].expr} AS ${k}`).join(', ');
  const dir=lbState.asc?'ASC':'DESC';
  const rows=await q(`SELECT ${dimExpr(dim)} AS _d, ${sel} FROM t ${whereClause()} GROUP BY 1 ORDER BY ${lbState.sort} ${dir} NULLS LAST LIMIT ${lim}`);
  const thead=document.querySelector('#lbTable thead'), tbody=document.querySelector('#lbTable tbody');
  thead.innerHTML=''; const trh=document.createElement('tr');
  const th0=document.createElement('th');th0.textContent=DIMS[dim].label;trh.appendChild(th0);
  cols.forEach(k=>{const th=document.createElement('th');th.textContent=METRICS[k].label;
    if(k===lbState.sort){th.className='sorted'+(lbState.asc?' asc':'');}
    th.onclick=()=>{if(lbState.sort===k)lbState.asc=!lbState.asc;else{lbState.sort=k;lbState.asc=false;}renderLeaderboard();};
    trh.appendChild(th);});
  thead.appendChild(trh);
  const maxBy={}; cols.forEach(k=>maxBy[k]=Math.max(0,...rows.map(r=>Math.abs(r[k]||0))));
  tbody.innerHTML='';
  if(!rows.length){tbody.innerHTML=`<tr><td colspan="${cols.length+1}" class="empty">no rows</td></tr>`;return;}
  for(const r of rows){
    const tr=document.createElement('tr');
    const td0=document.createElement('td');td0.textContent=labelFor(dim,r._d);
    td0.style.cursor='pointer';td0.title='click to filter';td0.onclick=()=>addFilter(dim,String(r._d));
    tr.appendChild(td0);
    cols.forEach(k=>{
      const td=document.createElement('td');td.className='bar-cell';
      const v=r[k]; const pct=maxBy[k]?Math.abs(v||0)/maxBy[k]*100:0;
      const cls=METRICS[k].good==='high'&&v!=null?(v>0?'pos':v<0?'neg':''):'';
      td.innerHTML=`<div class="bar" style="width:${pct}%"></div><span class="${cls}">${fmt(k,v)}</span>`;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
}

/* ---------- anomalies ---------- */
async function renderAnoms(){
  const el=document.getElementById('anoms'); el.innerHTML='';
  const w=whereClause();
  const cards=[];

  if(COLS.has('ifa')){
    const r=await q(`WITH d AS (SELECT ifa,COUNT(*) c FROM t ${w?w+' AND':'WHERE'} ifa IS NOT NULL AND ifa<>'' GROUP BY 1)
      SELECT COUNT(*) FILTER(WHERE c>1) dups, COUNT(*) tot, COALESCE(MAX(c),0) mx FROM d`);
    const x=r[0]||{};
    const top=await q(`SELECT ifa,COUNT(*) c FROM t ${w?w+' AND':'WHERE'} ifa<>'' GROUP BY 1 HAVING COUNT(*)>1 ORDER BY c DESC LIMIT 5`);
    cards.push(card('Repeated devices (IFA)',
      `${fmtInt(x.dups)} of ${fmtInt(x.tot)} devices appear more than once · max ${fmtInt(x.mx)}×`,
      top.map(t=>`<tr><td>${t.ifa.slice(0,18)}…</td><td>${t.c}×</td></tr>`).join(''),
      x.dups>x.tot*0.3?'bad':x.dups>0?'warn':'good'));
  }
  if(COLS.has('ip')){
    const top=await q(`SELECT ip,COUNT(DISTINCT NULLIF(ifa,'')) dev,COUNT(*) c FROM t ${w?w+' AND':'WHERE'} ip<>'' GROUP BY 1 HAVING COUNT(DISTINCT NULLIF(ifa,''))>3 ORDER BY dev DESC LIMIT 5`);
    cards.push(card('Shared IPs (many devices)',
      `${top.length?'IPs serving >3 distinct devices — possible proxy/DC traffic':'none flagged'}`,
      top.map(t=>`<tr><td>${t.ip}</td><td>${t.dev} dev</td></tr>`).join(''),
      top.length>2?'warn':'good'));
  }
  if(have(['sspDealId','wins','impressions'])){
    const r=await q(`SELECT sspDealId d, ${SUM('wins')} w, ${SUM('impressions')} i FROM t ${w?w+' AND':'WHERE'} sspDealId<>'' GROUP BY 1 HAVING ${SUM('wins')}>0 AND ${SUM('impressions')}=0 ORDER BY w DESC LIMIT 6`);
    cards.push(card('Deals winning but not rendering',
      r.length?`${r.length} deal(s) have wins with zero impressions`:'all winning deals render',
      r.map(t=>`<tr><td>${t.d}</td><td>${fmtInt(t.w)} wins · 0 impr</td></tr>`).join(''),
      r.length?'bad':'good'));
  }
  if(have(['clicks','impressions','siteAppName'])){
    const r=await q(`SELECT siteAppName d, ${RATIO('clicks','impressions')} ctr, ${SUM('impressions')} i
      FROM t ${w} GROUP BY 1 HAVING ${SUM('impressions')}>=20 ORDER BY ctr DESC NULLS LAST LIMIT 6`);
    cards.push(card('Highest CTR apps (≥20 impr)',
      'inflated CTR can indicate click fraud or misrendering',
      r.map(t=>`<tr><td>${(t.d||'(none)').slice(0,22)}</td><td>${fmtPct(t.ctr)} · ${fmtInt(t.i)} impr</td></tr>`).join(''),
      (r[0]?.ctr||0)>0.15?'warn':'good'));
  }
  el.innerHTML = cards.join('') || '<div class="empty">no signal columns available</div>';
}
function card(title,sub,rows,level){
  const col=level==='bad'?'var(--bad)':level==='warn'?'var(--warn)':'var(--good)';
  return `<div class="panel" style="border-left:3px solid ${col}">
    <div style="font-weight:600;margin-bottom:4px">${title}</div>
    <div class="mut" style="font-size:11px;margin-bottom:8px">${sub}</div>
    ${rows?`<table>${rows}</table>`:''}</div>`;
}

/* ---------- filter chips ---------- */
async function addFilter(dim,val){
  (filters[dim]??=new Set()).add(val);
  renderChips(); await refreshAll();
}
function removeFilter(dim,val){
  filters[dim]?.delete(val); if(filters[dim]&&!filters[dim].size)delete filters[dim];
  renderChips(); refreshAll();
}
function renderChips(){
  const el=document.getElementById('filterChips'); el.innerHTML='';
  for(const [dim,set] of Object.entries(filters)){
    for(const v of set){
      const c=document.createElement('span');c.className='chip';
      c.innerHTML=`<b>${DIMS[dim].label}</b> ${labelFor(dim,v)} <span class="x">✕</span>`;
      c.querySelector('.x').onclick=()=>removeFilter(dim,v);
      el.appendChild(c);
    }
  }
}
// when a filter dimension is chosen, load its distinct values into a temporary multiselect
document.getElementById('addFilterDim').addEventListener('change',async e=>{
  const dim=e.target.value; if(!dim)return; e.target.value='';
  const vals=await q(`SELECT ${dimExpr(dim)} AS d, ${SUM('bids')} b FROM t ${whereClause()} GROUP BY 1 ORDER BY b DESC NULLS LAST LIMIT 200`);
  const choice=await pickValues(DIMS[dim].label,vals.map(v=>[String(v.d),labelFor(dim,v.d)]));
  if(choice&&choice.length){choice.forEach(v=>(filters[dim]??=new Set()).add(v));renderChips();refreshAll();}
});
// simple modal multi-select
function pickValues(title,pairs){
  return new Promise(res=>{
    const ov=document.createElement('div');ov.id='drop';ov.className='show';ov.style.zIndex=60;
    ov.innerHTML=`<div class="box" style="text-align:left;min-width:300px;max-height:70vh;overflow:auto">
      <h2 style="font-size:14px">Filter: ${title}</h2>
      <select multiple size="12" style="width:280px">${pairs.map(([v,l])=>`<option value="${v.replace(/"/g,'&quot;')}">${l}</option>`).join('')}</select>
      <div style="margin-top:12px;display:flex;gap:8px;justify-content:flex-end">
        <button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>Apply</button></div></div>`;
    document.body.appendChild(ov);
    const seln=ov.querySelector('select');
    ov.querySelector('[data-x]').onclick=()=>{ov.remove();res(null);};
    ov.querySelector('[data-ok]').onclick=()=>{const v=[...seln.selectedOptions].map(o=>o.value);ov.remove();res(v);};
  });
}

/* ---------- refresh ---------- */
let busy=false,again=false;
async function refreshAll(){
  if(busy){again=true;return;}
  busy=true;
  try{
    await Promise.all([renderKPIs(),renderFunnel(),renderTrend(),renderMatrix(),renderQuadrant(),renderLeaderboard(),renderAnoms()]);
    if(pvBuilt) await buildPivot();
  }catch(e){console.error(e);setStatus('query error: '+e.message,'err');}
  busy=false; if(again){again=false;refreshAll();}
}

/* ---------- wire controls ---------- */
['tsMetric','tsSplit'].forEach(id=>document.getElementById(id).onchange=renderTrend);
['mxRow','mxCol','mxMetric'].forEach(id=>document.getElementById(id).onchange=renderMatrix);
['qDim','qX','qY','qSize'].forEach(id=>document.getElementById(id).onchange=renderQuadrant);
['lbDim','lbLimit'].forEach(id=>document.getElementById(id).onchange=renderLeaderboard);
['dateFrom','dateTo'].forEach(id=>document.getElementById(id).onchange=refreshAll);
document.getElementById('reloadBtn').onclick=refreshAll;

/* ---------- file loading ---------- */
document.getElementById('pickBtn').onclick=()=>document.getElementById('file').click();
document.getElementById('file').onchange=async e=>{const f=e.target.files[0];if(f)loadBuffer(await f.arrayBuffer(),f.name);};
const dz=document.getElementById('drop');
window.addEventListener('dragover',e=>{e.preventDefault();dz.classList.add('show');});
dz.addEventListener('dragleave',e=>{if(e.target===dz)dz.classList.remove('show');});
window.addEventListener('drop',async e=>{e.preventDefault();dz.classList.remove('show');
  const f=e.dataTransfer.files[0];if(f)loadBuffer(await f.arrayBuffer(),f.name);});

/* ---------- query library ---------- */
let QUERIES=[]; let qlResult=null;
const qlEl=id=>document.getElementById(id);
const slug=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||('q-'+Date.now());

async function loadQueries(){
  try{
    const r=await fetch('queries.json',{cache:'no-store'});
    if(!r.ok) throw new Error('HTTP '+r.status);
    const j=await r.json();
    QUERIES=Array.isArray(j)?j:(j.queries||[]);
  }catch(e){ QUERIES=[]; }
  renderQuerySelect();
}
function renderQuerySelect(keepId){
  const sel=qlEl('qlSelect'); const cur=keepId||sel.value;
  sel.innerHTML='';
  if(!QUERIES.length){ sel.appendChild(opt('','(no saved queries)')); onQuerySelect(); return; }
  const cats={};
  QUERIES.forEach(q=>{(cats[q.category||'Other']??=[]).push(q);});
  Object.keys(cats).sort().forEach(cat=>{
    const g=document.createElement('optgroup'); g.label=cat;
    cats[cat].forEach(q=>{const o=opt(q.id,q.name); g.appendChild(o);});
    sel.appendChild(g);
  });
  if(cur && QUERIES.some(q=>q.id===cur)) sel.value=cur;
  onQuerySelect();
}
const currentQuery=()=>QUERIES.find(q=>q.id===qlEl('qlSelect').value);
const detectParams=sql=>{const s=new Set();(sql||'').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,(_,n)=>{s.add(n);return _;});return [...s];};

function onQuerySelect(){
  const q=currentQuery();
  qlEl('qlDesc').textContent=q?(q.description||''):'';
  // mirror into AdOps editor fields
  if(q){ qlEl('qeName').value=q.name||''; qlEl('qeCat').value=q.category||''; qlEl('qeDesc').value=q.description||''; qlEl('qeSql').value=q.sql||''; }
  renderParams(q);
}
function renderParams(q){
  const box=qlEl('qlParams'); box.innerHTML='';
  if(!q) return;
  const declared=Object.fromEntries((q.params||[]).map(p=>[p.name,p]));
  detectParams(q.sql).forEach(name=>{
    const meta=declared[name]||{name,type:'text'};
    const field=document.createElement('div'); field.className='field';
    const lbl=document.createElement('label'); lbl.textContent=meta.label||name; field.appendChild(lbl);
    let inp;
    if(meta.type==='select' && Array.isArray(meta.options)){
      inp=document.createElement('select');
      meta.options.forEach(o=>inp.appendChild(opt(String(o),String(o))));
    }else{
      inp=document.createElement('input');
      inp.type=meta.type==='number'?'number':(meta.type==='date'?'date':'text');
    }
    inp.id='qp_'+name;
    if(meta.default!=null) inp.value=meta.default;
    field.appendChild(inp); box.appendChild(field);
  });
}
function buildSql(q){
  const declared=Object.fromEntries((q.params||[]).map(p=>[p.name,p]));
  let sql=q.sql;
  detectParams(sql).forEach(name=>{
    const meta=declared[name]||{name,type:'text'};
    const el=qlEl('qp_'+name); const raw=el?el.value:'';
    let rep;
    if(meta.type==='number'){ const n=Number(raw); rep=isFinite(n)?String(n):'0'; }
    else { rep="'"+String(raw).replace(/'/g,"''")+"'"; }
    sql=sql.replace(new RegExp('\\{\\{\\s*'+name+'\\s*\\}\\}','g'),rep);
  });
  return sql;
}
async function runSql(sql,label){
  if(!COLS.size){ qlEl('qlMeta').textContent='Load a CSV first — there is no data to query yet.'; return; }
  qlEl('qlMeta').textContent='running …';
  const t0=performance.now();
  let res;
  try{ res=await conn.query(sql); }
  catch(e){ qlEl('qlMeta').innerHTML='<span class="neg">SQL error: '+escapeHtml(e.message)+'</span>'; return; }
  const ms=Math.round(performance.now()-t0);
  const cols=res.schema.fields.map(f=>f.name);
  const rows=res.toArray().map(r=>{const o=r.toJSON();for(const k in o){if(typeof o[k]==='bigint')o[k]=Number(o[k]);}return o;});
  qlResult={cols,rows,name:label||'query'};
  renderResultTable('qlTable',cols,rows);
  fillChartControls(qlResult,'qlChartType','qlChartX','qlChartY');
  qlSetView(qlEl('qlChart').style.display!=='none'?'chart':'table');
  qlEl('qlMeta').textContent=`${rows.length.toLocaleString()} rows · ${ms} ms`+(rows.length>1000?'  (showing first 1000 — download for full set)':'');
  ['dlCsv','dlJson','dlXlsx'].forEach(id=>qlEl(id).disabled=false);
  qlEl('qlViewToggle').style.display='flex';
}
function escapeHtml(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));}
function renderResultTable(tableId,cols,rows){
  const tbl=document.getElementById(tableId);
  const thead=tbl.querySelector('thead'), tbody=tbl.querySelector('tbody');
  thead.innerHTML=''; const tr=document.createElement('tr');
  cols.forEach(c=>{const th=document.createElement('th');th.textContent=c;th.style.cursor='default';tr.appendChild(th);});
  thead.appendChild(tr);
  tbody.innerHTML='';
  rows.slice(0,1000).forEach(r=>{
    const trr=document.createElement('tr');
    cols.forEach(c=>{const td=document.createElement('td');const v=r[c];td.textContent=(v==null?'':String(v));trr.appendChild(td);});
    tbody.appendChild(trr);
  });
}

/* ---------- result charts (shared by query library + pivot) ---------- */
function inferNumericCols(result){
  const num=[];
  result.cols.forEach(c=>{ let n=0,t=0; for(const r of result.rows.slice(0,80)){const v=r[c]; if(v==null||v==='')continue; t++; if(typeof v==='number') n++;} if(t&&n/t>=0.8) num.push(c); });
  return num;
}
function fillChartControls(result,typeId,xId,yId){
  const num=inferNumericCols(result); const cats=result.cols.filter(c=>!num.includes(c));
  const x=document.getElementById(xId), y=document.getElementById(yId);
  x.innerHTML=''; result.cols.forEach(c=>x.appendChild(opt(c,c))); x.value=cats[0]||result.cols[0];
  y.innerHTML=''; const yChoices=num.length?num:result.cols.slice(1);
  yChoices.forEach(c=>y.appendChild(opt(c,c)));
  [...y.options].forEach((o,i)=>o.selected=i<Math.min(3,yChoices.length));
}
function drawResultChart(divId,result,type,xCol,yCols){
  const inst=chart(divId);
  const rows=result.rows.slice(0,60);
  const cats=rows.map(r=>String(r[xCol]??''));
  if(type==='pie'){
    const y=yCols[0]; const data=rows.map(r=>({name:String(r[xCol]??''),value:Number(r[y])||0}));
    inst.setOption({tooltip:{trigger:'item'},legend:{type:'scroll',bottom:0,textStyle:{color:'#8b949e'}},
      series:[{type:'pie',radius:['38%','66%'],data,label:{color:'#cdd9e5'}}]},true);
  }else{
    const isH=type==='hbar';
    const series=yCols.map(y=>({name:y,type:(type==='line'||type==='area')?'line':'bar',
      smooth:type==='area',areaStyle:type==='area'?{opacity:.15}:undefined,
      data:rows.map(r=>Number(r[y])||0)}));
    const catAxis={type:'category',data:cats,axisLabel:{color:'#8b949e',rotate:isH?0:35,formatter:v=>v.length>16?v.slice(0,15)+'…':v}};
    const valAxis={type:'value',axisLabel:{color:'#8b949e'}};
    inst.setOption({tooltip:{trigger:'axis'},legend:{type:'scroll',top:0,textStyle:{color:'#8b949e'}},
      grid:{left:isH?170:55,right:20,top:30,bottom:isH?30:95},
      xAxis:isH?valAxis:catAxis,yAxis:isH?catAxis:valAxis,series},true);
  }
  setTimeout(()=>inst.resize(),30);
}
function qlSetView(view){
  const showChart=view==='chart';
  qlEl('qlChart').style.display=showChart?'block':'none';
  qlEl('qlChartControls').style.display=showChart?'flex':'none';
  qlEl('qlTable').parentElement.style.display=showChart?'none':'block';
  if(showChart&&qlResult){
    const ys=[...qlEl('qlChartY').selectedOptions].map(o=>o.value);
    drawResultChart('qlChart',qlResult,qlEl('qlChartType').value,qlEl('qlChartX').value,ys.length?ys:[inferNumericCols(qlResult)[0]].filter(Boolean));
  }
}

/* ---------- downloads (generic) ---------- */
function triggerDownload(filename,blob){
  const url=URL.createObjectURL(blob); const a=document.createElement('a');
  a.href=url; a.download=filename; document.body.appendChild(a); a.click();
  a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function toCSV(cols,rows){
  const esc=v=>{ if(v==null) return ''; const s=String(v); return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s; };
  const lines=[cols.map(esc).join(',')];
  rows.forEach(r=>lines.push(cols.map(c=>esc(r[c])).join(',')));
  return lines.join('\r\n');
}
function exportResult(result,fmt){
  if(!result||!result.rows.length) return;
  const fname=slug(result.name||'result')+'-'+new Date().toISOString().slice(0,19).replace(/[:T]/g,'')+'.'+fmt;
  if(fmt==='csv') triggerDownload(fname,new Blob([toCSV(result.cols,result.rows)],{type:'text/csv;charset=utf-8'}));
  else if(fmt==='json') triggerDownload(fname,new Blob([JSON.stringify(result.rows,null,2)],{type:'application/json'}));
  else if(fmt==='xlsx'){ const X=window.XLSX; if(!X){alert('Excel library not loaded');return;}
    const aoa=[result.cols,...result.rows.map(r=>result.cols.map(c=>r[c]))];
    const ws=X.utils.aoa_to_sheet(aoa); const wb=X.utils.book_new(); X.utils.book_append_sheet(wb,ws,'data');
    X.writeFile(wb,fname); }
}
qlEl('dlCsv').onclick=()=>exportResult(qlResult,'csv');
qlEl('dlJson').onclick=()=>exportResult(qlResult,'json');
qlEl('dlXlsx').onclick=()=>exportResult(qlResult,'xlsx');
qlEl('qlViewTable').onclick=()=>qlSetView('table');
qlEl('qlViewChart').onclick=()=>qlSetView('chart');
['qlChartType','qlChartX','qlChartY'].forEach(id=>qlEl(id).onchange=()=>qlSetView('chart'));

/* library controls */
qlEl('qlSelect').onchange=onQuerySelect;
qlEl('qlRun').onclick=()=>{ const q=currentQuery(); if(!q){qlEl('qlMeta').textContent='No query selected.';return;} runSql(buildSql(q),q.name); };
qlEl('qlAdops').onclick=()=>{ const ed=qlEl('qlEditor'); ed.style.display=ed.style.display==='none'?'block':'none'; };

/* AdOps editor */
qlEl('qeRun').onclick=()=>runSql(qlEl('qeSql').value,qlEl('qeName').value||'(test)');
qlEl('qeSave').onclick=()=>{
  const name=qlEl('qeName').value.trim(); const sql=qlEl('qeSql').value.trim();
  if(!name||!sql){ alert('Name and SQL are required.'); return; }
  const declared=detectParams(sql).map(n=>({name:n,label:n,type:'text'}));
  const existing=currentQuery();
  const id=(existing&&existing.name===name)?existing.id:slug(name);
  const obj={id,name,category:qlEl('qeCat').value.trim()||'Other',description:qlEl('qeDesc').value.trim(),sql,params:(existing&&existing.id===id?existing.params:null)||declared};
  const i=QUERIES.findIndex(q=>q.id===id);
  if(i>=0) QUERIES[i]=obj; else QUERIES.push(obj);
  renderQuerySelect(id);
  qlEl('qlMeta').innerHTML='<span class="pos">Saved “'+escapeHtml(name)+'” to the working library. Export queries.json + redeploy to publish.</span>';
};
qlEl('qeDelete').onclick=()=>{
  const q=currentQuery(); if(!q) return;
  if(!confirm('Delete “'+q.name+'” from the working library?')) return;
  QUERIES=QUERIES.filter(x=>x.id!==q.id); renderQuerySelect();
  qlEl('qlMeta').innerHTML='<span class="warn">Deleted locally. Export queries.json + redeploy to publish.</span>';
};
qlEl('qeExport').onclick=()=>triggerDownload('queries.json',new Blob([JSON.stringify({version:1,queries:QUERIES},null,2)],{type:'application/json'}));
qlEl('qeImport').onclick=()=>qlEl('qeImportFile').click();
qlEl('qeImportFile').onchange=async e=>{ const f=e.target.files[0]; if(!f)return;
  try{ const j=JSON.parse(await f.text()); QUERIES=Array.isArray(j)?j:(j.queries||[]); renderQuerySelect();
    qlEl('qlMeta').innerHTML='<span class="pos">Imported '+QUERIES.length+' queries into the working library.</span>'; }
  catch(err){ alert('Invalid queries.json: '+err.message); } };

/* ---------- pivot builder (no-SQL) ---------- */
let pvResult=null, pvBuilt=false;
const pvEl=id=>document.getElementById(id);
function fillPivotControls(){
  const dims=availDims(), mets=availMetrics();
  fillDimSelect(pvEl('pvRow1'),pick(dims,['siteAppName','region','campaignId']));
  fillDimSelect(pvEl('pvRow2'),'',[['','— no 2nd row —']]);
  fillDimSelect(pvEl('pvCol'),'',[['','— no columns —']]);
  fillMetricSelect(pvEl('pvMeasure'),pick(mets,['bids','winRate','impressions']));
}
async function buildPivot(){
  if(!COLS.size){ pvEl('pvMeta').textContent='Load a CSV first.'; return; }
  const r1=pvEl('pvRow1').value, r2=pvEl('pvRow2').value, col=pvEl('pvCol').value, mk=pvEl('pvMeasure').value;
  const rowDims=[r1,...(r2&&r2!==r1?[r2]:[])];
  const m=METRICS[mk]; const dims=[...rowDims,...(col&&!rowDims.includes(col)?[col]:[])];
  const sql=`SELECT ${dims.map((d,i)=>`${dimExpr(d)} AS d${i}`).join(', ')}, ${m.expr} AS measure FROM t ${whereClause()} GROUP BY ${dims.map((_,i)=>i+1).join(',')}`;
  let raw; const t0=performance.now();
  try{ raw=await q(sql); }catch(e){ pvEl('pvMeta').innerHTML='<span class="neg">'+escapeHtml(e.message)+'</span>'; return; }
  const ms=Math.round(performance.now()-t0);
  let result;
  if(!col){
    const mlab=m.label, cols=[...rowDims.map(d=>DIMS[d].label),mlab];
    const rows=raw.map(row=>{const o={};rowDims.forEach((d,i)=>o[DIMS[d].label]=labelFor(d,row['d'+i]));o[mlab]=row.measure;return o;})
      .sort((a,b)=>(b[mlab]??-Infinity)-(a[mlab]??-Infinity));
    result={cols,rows,name:'pivot-'+rowDims.join('-')};
  }else{
    const ci=rowDims.length, totals={};
    raw.forEach(r=>{const cv=r['d'+ci];totals[cv]=(totals[cv]||0)+(Number(r.measure)||0);});
    const colVals=Object.keys(totals).sort((a,b)=>totals[b]-totals[a]).slice(0,30);
    const colLabels=colVals.map(v=>labelFor(col,v));
    const map=new Map();
    raw.forEach(r=>{const dv=rowDims.map((d,i)=>r['d'+i]);const key=dv.join('');
      if(!map.has(key))map.set(key,{dv,cells:{}}); map.get(key).cells[r['d'+ci]]=r.measure;});
    const cols=[...rowDims.map(d=>DIMS[d].label),...colLabels];
    const rows=[...map.values()].map(e=>{const o={};rowDims.forEach((d,i)=>o[DIMS[d].label]=labelFor(d,e.dv[i]));
      colVals.forEach((cv,k)=>o[colLabels[k]]=e.cells[cv]??null);return o;})
      .sort((a,b)=>colLabels.reduce((s,c)=>s+(Number(b[c])||0),0)-colLabels.reduce((s,c)=>s+(Number(a[c])||0),0));
    result={cols,rows,name:'pivot-'+rowDims.join('-')+'-by-'+col};
  }
  pvResult=result; pvBuilt=true;
  renderResultTable('pvTable',result.cols,result.rows);
  fillChartControls(result,'pvChartType','pvChartX','pvChartY');
  pvSetView(pvEl('pvChart').style.display!=='none'?'chart':'table');
  pvEl('pvMeta').textContent=`${result.rows.length.toLocaleString()} rows · ${ms} ms`;
  pvEl('pvViewToggle').style.display='flex';
  ['pvCsv','pvJson','pvXlsx'].forEach(id=>pvEl(id).disabled=false);
}
function pvSetView(view){
  const showChart=view==='chart';
  pvEl('pvChart').style.display=showChart?'block':'none';
  pvEl('pvChartControls').style.display=showChart?'flex':'none';
  pvEl('pvTable').parentElement.style.display=showChart?'none':'block';
  if(showChart&&pvResult){
    const ys=[...pvEl('pvChartY').selectedOptions].map(o=>o.value);
    drawResultChart('pvChart',pvResult,pvEl('pvChartType').value,pvEl('pvChartX').value,ys.length?ys:[inferNumericCols(pvResult)[0]].filter(Boolean));
  }
}
pvEl('pvBuild').onclick=buildPivot;
pvEl('pvCsv').onclick=()=>exportResult(pvResult,'csv');
pvEl('pvJson').onclick=()=>exportResult(pvResult,'json');
pvEl('pvXlsx').onclick=()=>exportResult(pvResult,'xlsx');
pvEl('pvTableBtn').onclick=()=>pvSetView('table');
pvEl('pvChartBtn').onclick=()=>pvSetView('chart');
['pvChartType','pvChartX','pvChartY'].forEach(id=>pvEl(id).onchange=()=>pvSetView('chart'));

/* ---------- boot ---------- */
(async()=>{
  setStatus('starting engine …');
  loadQueries();
  await initDB();
  setStatus('engine ready — load a CSV','ok');
  // ?src=URL auto-load (for embedding: platform passes an export endpoint)
  const src=new URLSearchParams(location.search).get('src');
  if(src){
    try{setStatus('fetching '+src+' …');const r=await fetch(src);loadBuffer(await r.arrayBuffer(),src.split('/').pop()||'data.csv');}
    catch(e){setStatus('fetch failed: '+e.message,'err');}
  }
})();
