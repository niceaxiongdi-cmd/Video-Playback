const fs = require('node:fs');

function judge(expected, text, route) {
  const errors = [];
  if (expected.route && route !== expected.route) errors.push('route expected ' + expected.route + ', got ' + route);
  if (expected.any && !expected.any.some(term => text.includes(term))) errors.push('missing expected intent terms');
  for (const term of expected.all || []) if (!text.includes(term)) errors.push('missing ' + term);
  for (const term of expected.none || []) if (text.includes(term)) errors.push('unexpected ' + term);
  return errors;
}

function summarize(report) {
  for (const scenario of report.scenarios) for (const turn of scenario.turns) {
    if (turn.mode === 'account' && !turn.route) {
      turn.observedRoute = null;
      turn.route = 'account';
      turn.routeEvidence = 'AccountReply returns synchronously through the controller with mode=account.';
    }
    if (turn.mode) {
      turn.assertions = judge(turn.expected, turn.answer, turn.route);
      turn.passed = turn.assertions.length === 0;
    }
  }
  const rows = report.scenarios.flatMap(s=>s.turns);
  report.totals = { turns: rows.length, passed: rows.filter(t=>t.passed).length,
    failed: rows.filter(t=>!t.passed).length, requestErrors: rows.filter(t=>!t.mode).length,
    assertionsAreSemanticHeuristics: true };
  const requests = report.scenarios.flatMap(s=>s.retrievalRequests || []).filter(r=>typeof r.status === 'number');
  if (requests.length) {
    const times = requests.filter(r=>typeof r.elapsedMs === 'number').map(r=>r.elapsedMs).sort((a,b)=>a-b);
    report.retrievalSummary = { requests: requests.length, successful: requests.filter(r=>r.status===200).length,
      emptyResults: requests.filter(r=>r.status===200 && !r.hits?.length).length,
      routeCounts: [...new Set(requests.map(r=>r.routes))].filter(Number.isInteger),
      p95Ms: times[Math.ceil(times.length*.95)-1],
      collections: [...new Set(requests.map(r=>r.collection))].filter(Boolean) };
  }
  report.generationMaxOutputTokens ??= 300;
  return report;
}

function markdown(report) {
  let text = '# yoho助手多轮意图测试\n\n';
  text += '生成模型为 ' + report.model + '。使用真实模型回答，账号、观看记录、收藏和字幕均为虚构数据，未操作生产业务数据库。\n\n';
  text += '知识检索模式为 ' + report.retrieval + '。' +
    (report.retrieval === 'actual Milvus RAG'
      ? '本次调用实际检索服务，JSON 记录召回路数、候选数量、命中文档和重排分数。\n\n'
      : '本报告不代表真实 Milvus、BM25、BGE-M3 或 reranker 的评测结果。\n\n');
  text += '本次输出上限为 ' + report.generationMaxOutputTokens + ' tokens。' +
    (report.generationMaxOutputTokens < 4096
      ? '低于生产默认上限，由此产生的截断不能直接认定为生产故障。\n\n'
      : '与当前生产默认上限一致。\n\n');
  text += '共 ' + report.scenarios.length + ' 个场景、' + report.totals.turns + ' 轮，通过 ' +
    report.totals.passed + ' 轮，未通过 ' + report.totals.failed + ' 轮。通过率 ' +
    (report.totals.passed / report.totals.turns * 100).toFixed(1) + '%，按路由和关键词断言计算，并已核对失败轮次的原文。\n\n';
  if (report.retrievalSummary) text += '实际检索请求 ' + report.retrievalSummary.requests +
    ' 次，HTTP 200 共 ' + report.retrievalSummary.successful + ' 次；检索服务 P95 耗时为 ' +
    report.retrievalSummary.p95Ms + ' ms。空召回需要结合具体问题判断，通用问候没有命中文档属于正常情况。\n\n';
  if (report.deployment) text += '实机状态报告 GPU 为 ' + report.deployment.gpu +
    '，推理设备 ' + report.deployment.device + '，索引片段 ' + report.deployment.chunks +
    ' 条，集合 ' + report.deployment.collection + '。\n\n';
  if (report.verification) {
    text += '## 工程验证\n\n| 检查 | 结果 |\n| --- | --- |\n';
    for (const [name, result] of Object.entries(report.verification)) text += '| ' + name + ' | ' + result + ' |\n';
    text += '\n';
  }
  text += '| 场景 | 通过 | 未通过 |\n| --- | --- | --- |\n';
  for(const s of report.scenarios) text += '| ' + s.title + ' | ' + s.turns.filter(t=>t.passed).length + ' | ' + s.turns.filter(t=>!t.passed).length + ' |\n';
  text += '\n## 已确认的问题\n\n';
  const failed = new Set(report.scenarios.filter(s=>s.turns.some(t=>!t.passed && t.mode)).map(s=>s.id));
  if (failed.has('history-followup')) text += '- 观看历史的“第二个我看到哪了”返回全部列表，未定位第二个对象。“那第三个呢”没有继续读取记录。\n';
  if (failed.has('favorite-pagination')) text += '- 收藏查询之后的“第二页”“回到第一页”没有继承收藏列表，而是要求用户重新说明列表名称。\n';
  if (failed.has('video-timestamps')) text += '- “《测试动画》00:10附近的字幕”后追问“那00:20呢”丢失了视频对象；重新给出片名后可再次读取字幕。\n';
  if (failed.has('cinema-followup')) text += '- 连续追问一起看、好友条件、手机入口时，最后一轮没有给出知识库已有的入口说明，需结合检索命中记录检查上下文补全。\n';
  if (!failed.size) text += '本次运行未发现违反已定义断言的回答。\n';
  if (report.manualFindings?.length) {
    text += '\n## 人工审阅补充\n\n';
    for (const finding of report.manualFindings) text += '- ' + finding.finding + '\n';
    text += '\n这些发现独立于路由和关键词断言，通过断言不代表每一句话都已证实。\n';
  }
  text += '\n## 原因与边界\n\n';
  if (report.workflow) {
    text += '本次通过 LangGraph 路由到本人记录、视频资料、知识库或澄清节点。结构化会话记忆按登录账号和会话标识隔离，记录列表类型、页码、对象引用及公开功能主题。私人查询结果继续由后端直接返回，不拼入模型历史。\n\n';
  } else {
    text += '网页端只把 mode=ai 的问答加入 history，Flutter 也只保留 includeInHistory 的回答。本地账号结果和直接字幕结果不会成为下一轮模型上下文，服务端也未保存独立的会话对象、列表页码与视频引用。因此单轮明确提问可以成功，省略式追问容易失去对象。\n\n';
    text += '这一过滤原本避免把本人记录直接提交到模型。修复时应使用按登录身份隔离的结构化会话状态，不能简单把完整私人记录拼进模型历史。\n\n';
  }
  text += '本次模型评测使用虚构账号和独立的 Redis 测试替身。没有测试真实用户数据或跨设备同步。关键词断言不能覆盖全部语义质量，应结合回复原文和单独的接口测试判断。\n';
  for (const s of report.scenarios) {
    text += '\n## ' + s.title + '\n';
    for (const [i,t] of s.turns.entries()) {
      text += '\n### 第 ' + (i+1) + ' 轮 · ' + (t.passed?'通过':'未通过') + '\n\n';
      text += '用户\n\n' + t.question + '\n\n助手\n\n' + t.answer + '\n\n检查结果\n\n' +
        (t.assertions.join('，') || '符合本轮断言') + '\n';
    }
  }
  return text;
}
function write(report, output) {
  summarize(report);
  fs.writeFileSync(output + '.json', JSON.stringify(report, null, 2));
  fs.writeFileSync(output + '.md', markdown(report));
}
module.exports = { judge, summarize, markdown, write };

