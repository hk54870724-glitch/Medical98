<template>
  <MainLayout>
    <div class="grid" style="gap:16px">
      <div class="stat-row">
        <a-card><a-statistic title="年度额度" :value="quota.annualLimit" :precision="2" prefix="￥" /></a-card>
        <a-card><a-statistic title="已通过" :value="quota.approvedAmount" :precision="2" prefix="￥" /></a-card>
        <a-card><a-statistic title="待审批" :value="quota.pendingAmount" :precision="2" prefix="￥" /></a-card>
        <a-card><a-statistic title="可用额度" :value="quota.availableAmount" :precision="2" prefix="￥" /></a-card>
      </div>
      <div class="page-card">
        <div class="toolbar">
          <a-select v-model="form.yearId" placeholder="报销年度" style="width:180px" @change="refreshQuota">
            <a-option v-for="y in context.availableYears" :key="y.id" :value="y.id">{{ y.yearNo || y.year_no }}年度</a-option>
          </a-select>
          <a-date-picker v-model="form.applyDate" value-format="YYYY-MM-DD" placeholder="报销日期" />
          <a-checkbox v-model="autoParseEnabled" style="font-size:13px;color:#86909c" title="开启后无需点击发票粘贴框：直接扫描即可自动解析并插入首行（连续扫描自动新增行，焦点在任意位置都生效）">扫描枪自动解析</a-checkbox>
          <template v-if="canSubmitForOthers">
            <a-tag :color="isSelfTarget ? 'green' : 'arcoblue'">{{ isSelfTarget ? '本人申请' : '代他人申请' }}</a-tag>
            <a-input ref="lookupInputRef" v-model="lookupNo" placeholder="代他人申请：工号或姓名（回车定位后光标跳转至发票粘贴框）" style="width:280px" @keydown.enter.prevent="doLookup" />
            <a-button :loading="lookingUp" @click="doLookup">检索员工</a-button>
            <a-button v-if="!isSelfTarget" @click="revertToSelf">恢复本人</a-button>
            <a-input :model-value="activeEmployee?.employeeNo || ''" disabled placeholder="工号" style="width:130px" />
          </template>
          <a-input v-else :model-value="activeEmployee?.employeeNo || ''" disabled style="width:150px" />
          <a-input :model-value="activeEmployee?.name || ''" disabled style="width:150px" />
          <span v-if="visibleChildren.length" style="color:#86909c;font-size:13px">子女：<a-tag v-for="c in visibleChildren" :key="c.id" :color="c.enabled===false?'orange':'arcoblue'">{{ c.childName }}{{ c.enabled===false ? `（待停用 自${formatDate(c.disabledDate)}起）` : '' }}</a-tag></span>
          <a-button type="outline" @click="clearRows">清除内容</a-button>
        </div>
        <div v-if="canSubmitForOthers && lookupResults.length" class="lookup-results">
          <span style="color:#86909c;font-size:13px">检索结果（点击选择）：</span>
          <a-button v-for="e in lookupResults" :key="e.id" size="small" :disabled="lookingUp" @click="chooseEmployee(e)">{{ e.employeeNo }} {{ e.name }}<span style="color:#86909c">（{{ e.department || '-' }}·{{ statusLabel(e.employmentStatus) }}）</span></a-button>
        </div>
        <a-alert type="info" style="margin-bottom:12px">退休人员自动按退休人员分类；非退休人员依据发票姓名自动识别为职工本人或已登记子女。报销类型仅可选择识别出的身份对应分类，未识别出身份时不可选择。报销金额=个人自付×报销比例。</a-alert>
        <a-alert v-if="canSubmitForOthers" type="warning" style="margin-bottom:12px">当前账号具备审批角色，默认提交本人申请，也可代任意启用员工提交：如需代他人申请，请在上方工号/姓名框输入后按回车或点击【检索员工】选定报销员工（支持工号、姓名模糊查询，工号或完整姓名精准定位后光标自动跳转至发票粘贴框），点击【恢复本人】可切回本人；额度按所选员工核算；自己提交的单据不能由本人审批。</a-alert>
        <a-alert v-if="quotaAdvice" type="error" style="margin-bottom:12px">
          <template #title>本次申请预计报销 ￥{{ quotaAdvice.total.toFixed(2) }}，超过可用额度 ￥{{ quotaAdvice.available.toFixed(2) }}（超出 ￥{{ quotaAdvice.overAmount.toFixed(2) }}）</template>
          <div>
            最后一张（最新录入，第1行{{ quotaAdvice.lastInvoiceNo ? `，发票号码 ${quotaAdvice.lastInvoiceNo}` : '' }}，报销比例 {{ Math.round(quotaAdvice.rate*100) }}%）：
            <template v-if="quotaAdvice.maxSelfPaid > 0">按可用额度计算，个人自付最大建议填入 <b>￥{{ quotaAdvice.maxSelfPaid.toFixed(2) }}</b>（预计报销 ￥{{ (quotaAdvice.maxSelfPaid*quotaAdvice.rate).toFixed(2) }}）。</template>
            <template v-else>其余发票已占满可用额度，本行无可用额度，建议减少本行或其他发票金额。</template>
            <a-button v-if="quotaAdvice.canFill" size="mini" type="outline" style="margin-left:8px" @click="applyAdvice">填入建议金额</a-button>
          </div>
        </a-alert>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><a-upload :auto-upload="false" :show-file-list="false" accept="image/*" @before-upload="scanQr"><a-button>识别发票二维码图片</a-button></a-upload><a-textarea ref="parseTextBoxRef" v-model="parseText" data-scanner-ignore placeholder="可粘贴发票文本或扫描枪输出（扫描后自动解析）" :auto-size="{minRows:2,maxRows:4}" style="min-width:260px;flex:1" @keydown.enter.prevent="onScannerEnter"/><a-button @click="parse">辅助解析并插入首行</a-button></div>
        <div class="apply-topbar">
          <div class="apply-totals">
            本次预计报销：<b>￥{{ requestedAmount.toFixed(2) }}</b>；提交后预计剩余：<b>￥{{ Math.max(0,quota.availableAmount-requestedAmount).toFixed(2) }}</b>
          </div>
          <div class="apply-actions">
            <a-button @click="addRow">新增发票</a-button>
            <a-button type="primary" :loading="submitting" @click="submit">提交申请</a-button>
          </div>
        </div>
        <div class="table-scroll">
          <a-table :data="form.details" :pagination="false" row-key="key">
            <template #columns>
              <a-table-column title="发票姓名"><template #cell="{record}"><a-input v-model="record.invoiceName" /></template></a-table-column>
              <a-table-column title="发票号码"><template #cell="{record}"><a-input v-model="record.invoiceNo" /></template></a-table-column>
              <a-table-column title="发票日期"><template #cell="{record}"><a-date-picker v-model="record.invoiceDate" value-format="YYYY-MM-DD" /></template></a-table-column>
              <a-table-column title="个人现金支付"><template #cell="{record}"><a-input-number v-model="record.cashPaid" :min="0" /></template></a-table-column>
              <a-table-column title="个人自付"><template #cell="{record}"><a-input-number v-model="record.selfPaid" :min="0" @change="calc" /></template></a-table-column>
              <a-table-column title="报销类型" :width="typeColumnWidth"><template #cell="{record}"><a-select v-model="record.typeId" :style="{width: typeSelectWidth + 'px'}" :placeholder="typePlaceholder(record)" :disabled="!typesOf(record).length"><a-option v-for="t in typesOf(record)" :key="t.id" :value="t.id">{{ typeLabel(t) }}</a-option></a-select></template></a-table-column>
              <a-table-column title="预计报销"><template #cell="{record}">￥{{ (Number(record.selfPaid||0)*Number(findRate(record.typeId)||0)).toFixed(2) }}</template></a-table-column>
              <a-table-column title="操作"><template #cell="{record}"><a-button status="danger" type="text" @click="removeRow(record.key)">删除</a-button></template></a-table-column>
            </template>
          </a-table>
        </div>
      </div>
    </div>
  </MainLayout>
</template>
<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { Message } from '@arco-design/web-vue';
import MainLayout from '../layouts/MainLayout.vue';
import { getContext, getQuota, createApplication, getCategories, lookupEmployee, searchEmployees } from '../api/reimbursement';
import http from '../api/http';
import { createUuid } from '../utils/uuid';
import { attachScannerCapture } from '../utils/scanner';
import { defaultApplyDate, formatDate } from '../utils/date';
import { insertParsedRow } from '../utils/invoiceRows';
import { childDisabledDateOf, resolveBeneficiaryType, validateInvoiceRelation } from '../utils/beneficiary';
import { computeQuotaAdvice } from '../utils/quota';
const context = reactive({availableYears:[],employee:null,children:[],canSubmitForOthers:false});
const quota = reactive({annualLimit:0,approvedAmount:0,pendingAmount:0,availableAmount:0});
const form = reactive({yearId:null,applyDate:defaultApplyDate(),details:[]});
const allTypes=ref([]); const submitting=ref(false); const parseText=ref(''); const autoParseEnabled=ref(true); let autoParseTimer=null; let stopScanner=null; let parsing=false;
// 代提交（审批角色）：通过检索工号选定报销员工
const canSubmitForOthers=computed(()=>context.canSubmitForOthers);
const lookupNo=ref(''); const lookingUp=ref(false); const lookupResults=ref([]);
// 精准定位员工后把光标从检索框跳转到发票粘贴框，避免后续扫码/粘贴内容误填入检索框
const lookupInputRef=ref(null); const parseTextBoxRef=ref(null);
const focusParseBox=async()=>{
  try{ lookupInputRef.value?.blur?.(); }catch{}
  await nextTick();
  try{ parseTextBoxRef.value?.focus?.(); }catch{}
};
// 在检索结果中精准定位：工号完全一致（忽略大小写/首尾空格）优先，其次姓名完全一致
const pickExactEmployee=(list,kw)=>{
  const key=String(kw||'').trim(); if(!key) return null;
  const lower=key.toLowerCase();
  const byNo=list.find(e=>String(e.employeeNo||'').trim().toLowerCase()===lower);
  if(byNo) return byNo;
  const byName=list.filter(e=>String(e.name||'').trim()===key);
  return byName.length===1?byName[0]:null;
};
const statusLabel=(s)=>({ACTIVE:'在职',RESIGNED:'离职',RETIRED:'退休'}[s]||s||'-');
const target=reactive({employee:null,children:[]});
// 管理角色默认本人申请（target.employee 为空即代表本人），检索后代他人申请
const isSelfTarget=computed(()=>!target.employee||(context.employee&&Number(target.employee.id)===Number(context.employee.id)));
const activeEmployee=computed(()=>canSubmitForOthers.value?(target.employee||context.employee):context.employee);
const activeChildren=computed(()=>canSubmitForOthers.value?(target.employee?target.children:context.children):context.children);
const revertToSelf=async()=>{ target.employee=null; target.children=[]; lookupNo.value=''; lookupResults.value=[]; await refreshQuota(); Message.success('已切回本人申请'); };
const localToday=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
// 申请页仅展示正常及待停用（停用起始日期未到）的子女；历史已停用子女仍参与停用起始日期前的发票校验
const visibleChildren=computed(()=>{const today=String(context.currentDate||localToday());return (activeChildren.value||[]).filter(c=>c.enabled!==false||(childDisabledDateOf(c)&&(!today||childDisabledDateOf(c)>today)));});
const requestedAmount = computed(()=>form.details.reduce((s,r)=>s + Number(r.selfPaid||0)*Number(findRate(r.typeId)||0),0));
const quotaAdvice = computed(()=>computeQuotaAdvice({rows:form.details,availableAmount:quota.availableAmount,getRate:findRate}));
const applyAdvice = ()=>{
  const advice=quotaAdvice.value;
  if(!advice) return;
  const row=form.details.find(r=>r.key===advice.lastKey);
  if(!row) return;
  row.selfPaid=advice.maxSelfPaid;
  Message.success(`已将最后一张（发票号码 ${advice.lastInvoiceNo||'-'}）的个人自付调整为 ￥${advice.maxSelfPaid.toFixed(2)}`);
};
const findRate=(id)=>Number(allTypes.value.find(t=>t.id===id)?.reimbursementRate||0);
// 报销类型下拉按最长选项文案计算显示宽度，避免展开后内容被截断
const typeLabel=(t)=>`${t.categoryName} / ${t.name}（${Math.round(t.reimbursementRate*100)}%）`;
const estimateTextWidth=(text)=>{
  let width=0;
  for(const ch of String(text||'')){
    if(/[\u2e80-\u9fff\uff00-\uffef]/.test(ch)) width+=15;
    else if(/[A-Z]/.test(ch)) width+=9.5;
    else width+=8;
  }
  return width;
};
const typeSelectWidth=computed(()=>{
  const widest=allTypes.value.reduce((max,t)=>Math.max(max,estimateTextWidth(typeLabel(t))),0);
  return Math.min(760, Math.max(240, Math.ceil(widest+64)));
});
const typeColumnWidth=computed(()=>typeSelectWidth.value+32);
// 报销分类判定与后端 classify 保持一致：退休优先，其次职工本人，最后登记子女
const currentYear = computed(()=>context.availableYears.find(y=>y.id===form.yearId)||null);
const beneficiaryTypeOf=(record)=>resolveBeneficiaryType({employee:activeEmployee.value,children:activeChildren.value,invoiceName:record?.invoiceName,invoiceDate:record?.invoiceDate,year:currentYear.value});
const childDisabledDateFor=(name)=>{const n=String(name||'').trim();const c=(activeChildren.value||[]).find(x=>String(x.childName||'').trim()===n);return childDisabledDateOf(c);};
const typesOf=(record)=>{
  const code=beneficiaryTypeOf(record);
  return ['EMPLOYEE','CHILD','RETIREE'].includes(code)?allTypes.value.filter(t=>t.categoryCode===code):[];
};
const typePlaceholder=(record)=>{
  if(!activeEmployee.value) return '请先选择报销员工';
  if(activeEmployee.value.employmentStatus!=='RETIRED'&&!(record?.invoiceName||'').trim()) return '请先填写发票姓名';
  const code=beneficiaryTypeOf(record);
  if(code==='CHILD_AMBIGUOUS') return '存在同名子女，无法自动判定';
  if(code==='CHILD_YEAR_NOT_ALLOWED') return '本年度不符合子女报销年度规则';
  if(code==='CHILD_DISABLED'){const dd=childDisabledDateFor(record?.invoiceName);return dd?`子女自${dd}起停用，发票日期须早于该日期`:'子女已停用，无法选择报销类型';}
  if(!code) return '发票姓名未匹配到报销分类';
  return '请选择报销类型';
};
// 姓名/员工/年度变化后同步该行类型：不在可选范围则置空或取首项，必要时提示
const syncRowType=(row,notify=false)=>{
  const options=typesOf(row);
  if(!options.some(t=>t.id===row.typeId)) row.typeId=options.length>0?options[0].id:null;
  if(!notify) return;
  const employee=activeEmployee.value;
  if(!employee||employee.employmentStatus==='RETIRED') return;
  const code=beneficiaryTypeOf(row);
  if(code==='CHILD_AMBIGUOUS') Message.warning('发票姓名存在同名子女，无法自动判定报销分类，请核对姓名');
  else if(code==='CHILD_DISABLED'){const dd=childDisabledDateFor(row.invoiceName);Message.warning(dd?`发票姓名“${row.invoiceName}”对应子女自${dd}起停用，仅该日期之前的发票可以申请`:'发票姓名对应子女已停用，无法选择报销类型');}
  else if(code==='CHILD_YEAR_NOT_ALLOWED') Message.warning(`${currentYear.value?.yearNo||''}年度不符合该员工子女报销年度规则，无法选择子女报销类型`);
  else if(!code&&(row.invoiceName||'').trim()) Message.warning('发票姓名既不是员工本人，也不是已登记子女，无法选择报销类型');
};
const typeWatchers=new Map();
const watchRowType=(row)=>{const stopName=watch(()=>row.invoiceName,(val,old)=>{if(String(val??'').trim()===String(old??'').trim())return;syncRowType(row,true);});const stopDate=watch(()=>row.invoiceDate,(val,old)=>{if(String(val??'')===String(old??''))return;syncRowType(row,true);});typeWatchers.set(row.key,()=>{stopName();stopDate();});};
const stopRowType=(key)=>{typeWatchers.get(key)?.();typeWatchers.delete(key);};
const syncAllRowTypes=()=>{form.details.forEach(row=>syncRowType(row));};
const makeBlankRow=()=>({key:createUuid(),invoiceName:'',invoiceNo:'',invoiceDate:'',cashPaid:0,selfPaid:0,typeId:null});
const addRow = () => {
  form.details.unshift(makeBlankRow());
  const row=form.details[0];
  syncRowType(row);
  watchRowType(row);
};
const removeRow=(key)=>{ if(form.details.length===1){clearRows();return;} stopRowType(key); form.details=form.details.filter(x=>x.key!==key); };
const clearRows=()=>{form.details.forEach(r=>stopRowType(r.key));form.details=[];addRow();};
// 代提交检索员工、切换年度、分类类型加载完成后，重新约束所有行的可选类型
watch([activeEmployee,activeChildren,()=>form.yearId,allTypes],()=>syncAllRowTypes());
const refreshQuota=async()=>{ const employeeId=activeEmployee.value?.id; if(form.yearId&&employeeId){const r=await getQuota(form.yearId, employeeId);Object.assign(quota,r.data);} };
const chooseEmployee=async(emp)=>{ if(!emp||lookingUp.value)return; lookingUp.value=true; try{ const r=await lookupEmployee(emp.employeeNo); target.employee=r.data.employee; target.children=r.data.children||[]; lookupNo.value=r.data.employee.employeeNo||emp.employeeNo; lookupResults.value=[]; await refreshQuota(); Message.success(`已选定报销员工：${r.data.employee.name}（${r.data.employee.employeeNo}）`); await focusParseBox(); }catch(e){ target.employee=null; target.children=[]; await refreshQuota(); Message.error({content:e.message,duration:5000}); await nextTick(); try{ lookupInputRef.value?.focus?.(); }catch{} } finally{ lookingUp.value=false; } };
const doLookup=async()=>{ const kw=lookupNo.value.trim(); if(!kw){Message.warning('请输入员工工号或姓名');return;} if(lookingUp.value)return; lookingUp.value=true; try{ const r=await searchEmployees(kw); const list=Array.isArray(r.data)?r.data:[]; lookupResults.value=list; lookingUp.value=false; if(!list.length){Message.warning('未找到匹配的员工，请检查工号或姓名');return;} const exact=pickExactEmployee(list,kw); if(exact){ await chooseEmployee(exact); } else if(list.length===1){ await chooseEmployee(list[0]); } }catch(e){ lookupResults.value=[]; lookingUp.value=false; Message.error({content:e.message,duration:5000}); } };
const calc=()=>{};
// 解析结果始终落在最上面一行：顶部为空白占位行则直接填入，否则在顶部插入新行（连续扫码/上传/粘贴逐条堆叠在最上方）
// 创建申请行前强制校验发票姓名与员工的关系：必须是员工本人或其已启用子女
const applyParsed=(d)=>{
  const relation=validateInvoiceRelation({employee:activeEmployee.value,children:activeChildren.value,invoiceName:d?.payerName,invoiceDate:d?.invoiceDate});
  if(!relation.ok){ Message.error({content:relation.message,duration:5000}); return false; }
  const prevTop=form.details[0];
  insertParsedRow(form.details,d,makeBlankRow);
  const top=form.details[0];
  if(top!==prevTop){ watchRowType(top); syncRowType(top,true); }
  else { syncRowType(top); }
  return true;
};
// 解析前先取走本次输入：无论成功、报错还是网址未解析出票据，都不在粘贴框残留旧内容，
// 避免下一次扫码把新二维码追加到上一条错误文本后面而再次解析失败。
const doParse=async(input,fromAuto=false)=>{const text=String(input||'').trim();if(!text){if(!fromAuto)Message.warning('请先粘贴发票文本');return;}if(parsing)return;parsing=true;if(parseText.value.trim()===text)parseText.value='';try{if(/^https?:\/\//i.test(text)){const r=await http.post('/parser/url-resolve',{url:text});const parsed=r.data?.parsed;if(parsed&&parsed.invoiceNo){if(applyParsed(parsed))Message.success('网址票据已解析，已插入首行');}else{Message.warning('网址未解析出发票信息，请手工录入');}}else{const r=await http.post('/parser/text',{text});if(applyParsed(r.data))Message.success('解析结果已插入首行');}}catch(e){Message.error({content:e.message,duration:5000})}finally{parsing=false;const next=parseText.value.trim();if(next&&next!==text&&autoParseEnabled.value)doParse(next,true)}};
const parse=()=>doParse(parseText.value.trim());
const onScannerEnter=()=>{parseText.value=parseText.value.trimEnd();parse();};
// 自动检测：输入稳定后（500ms无变化）且内容非空时自动触发
const setupAutoParse=()=>{watch(parseText,(val)=>{if(!autoParseEnabled.value)return;if(autoParseTimer)clearTimeout(autoParseTimer);const trimmed=val.trim();if(!trimmed)return;autoParseTimer=setTimeout(()=>{if(trimmed===parseText.value.trim()){doParse(trimmed);}},'500');});};
const scanQr=async(file)=>{try{if(!('BarcodeDetector' in window))throw new Error('当前浏览器不支持二维码图片识别，请使用最新版Edge/Chrome或粘贴二维码解码文本');const detector=new BarcodeDetector({formats:['qr_code']});const bitmap=await createImageBitmap(file);const codes=await detector.detect(bitmap);bitmap.close();if(!codes.length)throw new Error('未识别到二维码，请上传清晰的发票二维码图片');const raw=codes[0].rawValue||'';if(!raw)throw new Error('二维码内容为空');if(/^https?:\/\//i.test(raw)){const r=await http.post('/parser/url-resolve',{url:raw});const parsed=r.data?.parsed;if(parsed&&parsed.invoiceNo){if(applyParsed(parsed))Message.success('网址票据已下载并解析，已插入首行');}else{Message.warning('二维码为网址，已下载文件但未能解析出发票信息，请手工核对');}}else{const r=await http.post('/parser/text',{text:raw,originalName:file.name});if(applyParsed(r.data))Message.success('发票二维码已识别并插入首行');}}catch(e){Message.error({content:e.message||'二维码识别失败',duration:5000})}return false;};
const submit=async()=>{ if(!activeEmployee.value){Message.error({content:'请先检索并选定报销员工',duration:5000});return;} if(!form.yearId){Message.error({content:'请选择报销年度',duration:5000});return;} if(!form.applyDate){Message.error({content:'请选择报销日期',duration:5000});return;} for(let i=0;i<form.details.length;i++){const r=form.details[i];if(!r.invoiceName?.trim()){Message.error({content:`第${i+1}行缺少发票姓名`,duration:5000});return;}if(!r.invoiceNo?.trim()){Message.error({content:`第${i+1}行缺少发票号码`,duration:5000});return;}if(!r.invoiceDate){Message.error({content:`第${i+1}行缺少发票日期`,duration:5000});return;}if(Number(r.selfPaid)<=0){Message.error({content:`第${i+1}行个人自付必须大于0`,duration:5000});return;}if(!r.typeId){Message.error({content:typesOf(r).length>0?`第${i+1}行请选择报销类型`:`第${i+1}行发票姓名未匹配到报销分类，无法选择报销类型`,duration:5000});return;}} if(quotaAdvice.value){const a=quotaAdvice.value;Message.error({content:`本次申请预计报销￥${a.total.toFixed(2)}超过可用额度￥${a.available.toFixed(2)}（超出￥${a.overAmount.toFixed(2)}）${a.maxSelfPaid>0?`，最后一张个人自付最多建议填入￥${a.maxSelfPaid.toFixed(2)}`:'，请减少发票金额'}`,duration:5000});return;} submitting.value=true; try { const payload={yearId:form.yearId,applyDate:form.applyDate,employeeId:canSubmitForOthers.value?activeEmployee.value.id:undefined,details:form.details.map(r=>({invoiceName:r.invoiceName,invoiceNo:r.invoiceNo,invoiceDate:r.invoiceDate,totalAmount:Number(r.cashPaid||r.selfPaid||0),selfPaid:Number(r.selfPaid||0),typeId:r.typeId}))}; const r=await createApplication(payload); Message.success(`提交成功：${r.data.applicationNo}`); clearRows(); await refreshQuota(); } catch(e){Message.error({content:e.message,duration:5000});} finally{submitting.value=false;} };
onMounted(async()=>{setupAutoParse();stopScanner=attachScannerCapture({isEnabled:()=>autoParseEnabled.value,onScan:(text)=>{doParse(String(text||'').trim());}});try{ const c=await getContext();Object.assign(context,c.data); form.yearId=c.data.defaultYear.id; const r=await getCategories(); allTypes.value=r.data.flatMap(x=>x.types.map(t=>({...t,categoryName:x.name,categoryCode:x.code}))); addRow(); await refreshQuota(); }catch(e){Message.error({content:e.message,duration:5000});}});
onUnmounted(()=>{if(autoParseTimer)clearTimeout(autoParseTimer);stopScanner?.();stopScanner=null;});
</script>

<style scoped>
.apply-topbar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px;padding:10px 12px;background:#f7f8fa;border:1px solid #e5e6eb;border-radius:4px 4px 0 0}
.apply-totals{font-size:14px;color:#4e5969}
.apply-totals b{color:#1d2129;font-size:16px}
.apply-actions{display:flex;gap:8px}
.lookup-results{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;padding:8px 12px;background:#f7f8fa;border-radius:4px}
</style>
