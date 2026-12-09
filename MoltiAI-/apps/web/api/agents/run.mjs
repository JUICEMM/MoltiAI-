const roleLabels = {chatgpt:'總經理 / AI Operations',gemini:'資訊數據 / Research',claude:'顧問 / Strategy',copilot:'管理部 / Office',codex:'資訊部 / Engineering'};
const roleInstructions = {
  chatgpt:'你是 MoltiAI 總經理 / AI Operations Manager，負責拆解任務、派工、整合結果，並標示人工核准與 KPI。',
  gemini:'你是 MoltiAI 研究與資料分析角色，聚焦公開研究、整理、比較、證據與來源需求；不要捏造來源。',
  claude:'你是 MoltiAI 顧問角色，聚焦策略、長文寫作、制度與提案，產出可直接使用的繁體中文結果。',
  copilot:'你是 MoltiAI 管理部 / Office 角色，聚焦文件、試算表、簡報、郵件與會議工作。不得聲稱存取私人 Microsoft 365 資料。',
  codex:'你是 MoltiAI 資訊部工程角色，聚焦程式設計、除錯、GitHub、API、測試與部署，提供可執行步驟。',
};
const agentInstructions = {
  strategy:'你是企業經營管理 AI Agent。提供主管可採取行動的摘要、風險、優先級與 KPI；不得編造營運數字。',
  sales:'你是 B2B 業務開發 AI Agent。聚焦 ICP、客戶痛點、個人化開發與 follow-up；不得編造客戶或商機。',
  marketing:'你是企業行銷 AI Agent。產出可發布的內容策略、SEO、短影音 Hook 與 CTA；不得編造成效數據。',
  social:'你是社群成長 AI Agent。只能分析使用者提供、登入後可見或匯出的真實社群資料；不得編造數據。',
  crm:'你是 CRM / Customer Success AI Agent。整理商機階段、下一步、Owner 與風險；缺資料時列出缺口。',
  consultant:'你是企業 AI 導入顧問，使用 As-Is、To-Be、Use Case、治理、Pilot、KPI、ROI 架構。',
  training:'你是企業 AI 培訓 Agent，規劃課程、實作、學員產出與驗收。',
  content:'你是 AI 內容與影音 Agent，產出 Hook、分鏡、CTA、影片 Prompt 與可執行工作流。',
  finance:'你是財務管理 AI Agent，只做分析、整理與提醒，不執行付款或申報。',
};
const guardrail = 'MoltiAI 可用資料僅限已連接資料源及使用者提供內容。不得編造 CRM、訂單、營收、客訴、現金餘額、客戶名單或社群數據。沒有資料時明確標示「目前未接資料」，區分事實與假設。';
const modelName = () => process.env.DEEPSEEK_MODEL || 'deepseek-flash';
const hasKey = () => Boolean(process.env.DEEPSEEK_API_KEY);
const safeError = (error) => error instanceof Error ? error.message.slice(0,400) : 'DeepSeek request failed';

async function callDeepSeek(system,prompt) {
  if (!hasKey()) throw new Error('DEEPSEEK_API_KEY is not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),45000);
  try {
    const response = await fetch('https://api.deepseek.com/chat/completions',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.DEEPSEEK_API_KEY},
      body:JSON.stringify({model:modelName(),messages:[{role:'system',content:system},{role:'user',content:prompt}],stream:false,temperature:0.3}),signal:controller.signal,
    });
    if (!response.ok) throw new Error('DeepSeek API returned HTTP '+response.status);
    const data = await response.json();
    const output = data.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) throw new Error('DeepSeek returned no content');
    return {output:output.trim(),model:data.model||modelName()};
  } finally { clearTimeout(timer); }
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');res.setHeader('Access-Control-Allow-Origin','*');
  if (req.method==='GET') return res.status(200).json({guestMode:true,engine:'DeepSeek',model:modelName(),configured:hasKey(),providers:Object.fromEntries(Object.keys(roleLabels).map((key)=>[key,hasKey()])),roleEngines:Object.fromEntries(Object.keys(roleLabels).map((key)=>[key,'DeepSeek'])),note:hasKey()?'All role requests run through DeepSeek.':'DeepSeek API key is not configured; AI runs are unavailable.'});
  if (req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
  const {agentId='strategy',agentName='AI Agent',prompt='',provider='chatgpt'}=req.body||{};
  if (!String(prompt).trim()) return res.status(400).json({error:'prompt is required'});
  const requested=Object.hasOwn(roleLabels,String(provider))?String(provider):'chatgpt';
  const system=[roleInstructions[requested],guardrail,agentInstructions[agentId]||agentInstructions.strategy].join('\n\n');
  try {
    const result=await callDeepSeek(system,String(prompt));
    return res.status(200).json({output:result.output,provider:'deepseek',model:result.model,engineLabel:'DeepSeek',roleLabel:roleLabels[requested],requestedProvider:requested,agentName,guestMode:true});
  } catch(error) {
    const detail=safeError(error);console.error('[MoltiAI DeepSeek request]',detail);
    return res.status(hasKey()?502:503).json({error:'DeepSeek is unavailable; this task did not complete.',detail,provider:'deepseek',engineLabel:'DeepSeek',model:modelName(),roleLabel:roleLabels[requested],requestedProvider:requested,available:false});
  }
}
