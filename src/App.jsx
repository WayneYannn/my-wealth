import React, { useEffect, useMemo, useState } from "react";
import { Wallet, TrendingUp, Landmark, Plus, RefreshCw, LogIn, LogOut } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { supabase } from "./lib/supabase";

const FUNDS = [
  { code: "400030", name: "东方添益债券", category: "债券型 · 长债", profile: "中长期债券" },
  { code: "022184", name: "富国全球科技互联网股票(QDII)C", category: "QDII · 全球科技股票", profile: "海外科技主题股票" },
  { code: "000218", name: "国泰黄金ETF联接A", category: "黄金指数 · 商品主题", profile: "跟踪黄金资产的 ETF 联接基金" }
];
const ACCOUNTS = ["理财通", "支付宝", "招行卡"];
const NAV_PAGE_SIZE = 1000;
const money = n => new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 2 }).format(Number(n || 0));
const percent = n => n == null || !Number.isFinite(n) ? "—" : `${n >= 0 ? "+" : ""}${(n * 100).toFixed(2)}%`;
const dateUTC = value => new Date(`${value}T00:00:00Z`);
const shiftDate = (value, days) => {
  const d = dateUTC(value);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const shiftMonth = (value, months) => {
  const d = dateUTC(value);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a, b) => (dateUTC(b) - dateUTC(a)) / 86400000;

function hasDailyReturn(row) {
  return row.daily_return != null && Number.isFinite(Number(row.daily_return));
}

// When Eastmoney omits JZZZL, reconstruct the day's total return from the
// change in cumulative NAV. Cumulative NAV changes by the unit-NAV movement
// plus any distribution made on that date, so this preserves cash dividends.
// Never infer a return if either cumulative NAV or the prior unit NAV is absent.
function fillMissingDailyReturns(rows) {
  let inferredCount = 0;
  const normalized = rows.map((row, index) => {
    if (hasDailyReturn(row) || index === 0) return row;
    const previous = rows[index - 1];
    const previousUnit = Number(previous.unit_nav);
    const previousAccumulated = Number(previous.accumulated_nav);
    const currentAccumulated = Number(row.accumulated_nav);
    if (
      !Number.isFinite(previousUnit) || previousUnit <= 0 ||
      !Number.isFinite(previousAccumulated) ||
      !Number.isFinite(currentAccumulated)
    ) return row;
    const inferred = ((previousUnit + currentAccumulated - previousAccumulated) / previousUnit - 1) * 100;
    if (!Number.isFinite(inferred)) return row;
    inferredCount += 1;
    return { ...row, daily_return: inferred, daily_return_inferred: true };
  });
  return { rows: normalized, inferredCount };
}

function compoundReturns(rows) {
  if (!rows.length || !rows.every(hasDailyReturn)) return null;
  return rows.reduce((result, row) => result * (1 + Number(row.daily_return) / 100), 1) - 1;
}

function periodReturn(rows, targetDate) {
  if (rows.length < 2) return null;
  let baselineIndex = -1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].nav_date <= targetDate) baselineIndex = i;
    else break;
  }
  if (baselineIndex < 0 || baselineIndex === rows.length - 1) return null;
  return compoundReturns(rows.slice(baselineIndex + 1));
}

function buildIndexedSeries(rows, cutoff) {
  if (rows.length < 2) return { values: [], complete: false };
  let baselineIndex = -1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].nav_date <= cutoff) baselineIndex = i;
    else break;
  }
  if (baselineIndex < 0) baselineIndex = 0;
  const changes = rows.slice(baselineIndex + 1);
  if (!changes.length || !changes.every(hasDailyReturn)) return { values: [], complete: false };
  let index = 100;
  const values = [{ date: rows[baselineIndex].nav_date, indexedNav: 100 }];
  for (const row of changes) {
    index *= 1 + Number(row.daily_return) / 100;
    values.push({ date: row.nav_date, indexedNav: Number(index.toFixed(3)) });
  }
  return { values, complete: true };
}

function analyzeFund(rows) {
  if (!rows.length) return { basis: "暂无净值数据", values: [], metrics: null };
  const latest = rows[rows.length - 1];
  const first = rows[0];
  const lastDate = latest.nav_date;
  const fullPeriodReturn = compoundReturns(rows.slice(1));
  let maxDrawdown = null;
  if (fullPeriodReturn != null) {
    let index = 1;
    let peak = 1;
    maxDrawdown = 0;
    for (const row of rows.slice(1)) {
      index *= 1 + Number(row.daily_return) / 100;
      peak = Math.max(peak, index);
      maxDrawdown = Math.min(maxDrawdown, index / peak - 1);
    }
  }
  const elapsedDays = Math.max(1, daysBetween(first.nav_date, lastDate));
  const annualized = fullPeriodReturn != null && elapsedDays >= 365
    ? Math.pow(1 + fullPeriodReturn, 365.25 / elapsedDays) - 1
    : null;
  return {
    basis: "按统计区间逐日连乘每日涨跌幅；某区间缺少数据时，仅该区间不显示收益。",
    values: rows,
    metrics: {
      week: periodReturn(rows, shiftDate(lastDate, -7)),
      month: periodReturn(rows, shiftMonth(lastDate, -1)),
      ytd: periodReturn(rows, `${lastDate.slice(0, 4)}-01-01`),
      year: periodReturn(rows, shiftMonth(lastDate, -12)),
      totalReturn: fullPeriodReturn,
      annualized,
      maxDrawdown,
      latestDate: lastDate,
      firstDate: first.nav_date,
      latestUnitNav: Number(latest.unit_nav),
      count: rows.length
    }
  };
}

export default function App() {
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("overview");
  const [savings, setSavings] = useState([]);
  const [navs, setNavs] = useState([]);
  const [holdings, setHoldings] = useState([]);
  const [holdingDrafts, setHoldingDrafts] = useState({});
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [balances, setBalances] = useState({ "理财通": "", "支付宝": "", "招行卡": "" });
  const [notice, setNotice] = useState("");
  const [selectedFund, setSelectedFund] = useState("400030");
  const [chartRange, setChartRange] = useState("1Y");

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => listener.subscription.unsubscribe();
  }, []);

  async function loadData() {
    if (!supabase || !session) return;
    setBusy(true);
    const { data: savingsData, error: savingsError } = await supabase
      .from("savings_snapshots").select("*").order("month", { ascending: false });

    if (savingsError) setNotice(`储蓄数据读取失败：${savingsError.message}`);
    else setSavings(savingsData || []);

    const { data: holdingsData, error: holdingsError } = await supabase
      .from("fund_holdings").select("*").order("fund_code", { ascending: true });
    if (holdingsError) setNotice(`持仓数据读取失败：${holdingsError.message}`);
    else {
      const savedHoldings = holdingsData || [];
      setHoldings(savedHoldings);
      setHoldingDrafts(Object.fromEntries(savedHoldings.map(row => [row.fund_code, {
        shares: String(row.shares)
      }])));
    }

    // Supabase projects commonly cap a response at 1,000 rows. Page through
    // the complete NAV table so the three funds' full histories are available.
    let allNavs = [];
    let offset = 0;
    while (true) {
      const { data, error } = await supabase
        .from("fund_navs")
        .select("fund_code,nav_date,unit_nav,accumulated_nav,daily_return")
        .in("fund_code", FUNDS.map(f => f.code))
        .order("fund_code", { ascending: true })
        .order("nav_date", { ascending: true })
        .range(offset, offset + NAV_PAGE_SIZE - 1);
      if (error) {
        setNotice(`基金数据读取失败：${error.message}`);
        setBusy(false);
        return;
      }
      allNavs = allNavs.concat(data || []);
      if (!data || data.length < NAV_PAGE_SIZE) break;
      offset += NAV_PAGE_SIZE;
    }
    setNavs(allNavs);
    setBusy(false);
  }
  useEffect(() => { loadData(); }, [session]);

  const monthRows = savings.filter(x => String(x.month).startsWith(month));
  const total = monthRows.reduce((sum, x) => sum + Number(x.balance), 0);
  const latestNavs = FUNDS.map(f => {
    const rawRows = navs.filter(n => n.fund_code === f.code);
    const filled = fillMissingDailyReturns(rawRows);
    const rows = filled.rows;
    const analysis = analyzeFund(rows);
    return { ...f, latest: rows.at(-1), rows, analysis, inferredCount: filled.inferredCount };
  });
  const activeFund = latestNavs.find(f => f.code === selectedFund) || latestNavs[0];
  const activeAnalysis = activeFund?.analysis;
  const chartResult = useMemo(() => {
    if (!activeFund?.rows?.length) return { values: [], complete: false };
    const latestDate = activeFund.rows.at(-1).nav_date;
    const cutoff = chartRange === "1M" ? shiftMonth(latestDate, -1)
      : chartRange === "3M" ? shiftMonth(latestDate, -3)
      : chartRange === "1Y" ? shiftMonth(latestDate, -12) : activeFund.rows[0].nav_date;
    return buildIndexedSeries(activeFund.rows, cutoff);
  }, [activeFund, chartRange]);
  const chartData = chartResult.values;

  async function signIn(e) {
    e.preventDefault(); setBusy(true); setNotice("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setNotice(error ? error.message : "登录成功");
    setBusy(false);
  }
  async function signUp() {
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase.auth.signUp({ email, password });
    setNotice(error ? error.message : "注册请求已提交。如启用了邮箱验证，请先查收验证邮件。");
    setBusy(false);
  }
  function updateHoldingDraft(code, field, value) {
    setHoldingDrafts(current => ({
      ...current,
      [code]: { ...(current[code] || { shares: "" }), [field]: value }
    }));
  }

  async function saveHolding(fund, e) {
    e.preventDefault();
    if (!supabase || !session) return;
    const draft = holdingDrafts[fund.code] || {};
    const shares = Number(draft.shares);
    const latestNav = latestNavs.find(row => row.code === fund.code)?.latest;
    if (!Number.isFinite(shares) || shares <= 0 || !latestNav || !Number.isFinite(Number(latestNav.unit_nav))) {
      setNotice("请填写大于 0 的持有份额，并确认该基金已有最新净值数据。");
      return;
    }
    setBusy(true); setNotice("");
    const baselineNav = Number(latestNav.unit_nav);
    const record = {
      user_id: session.user.id,
      fund_code: fund.code,
      shares,
      baseline_nav: baselineNav,
      baseline_value: shares * baselineNav,
      as_of_date: latestNav.nav_date
    };
    const { data, error } = await supabase.from("fund_holdings")
      .upsert(record, { onConflict: "user_id,fund_code" }).select().single();
    if (error) setNotice(`持仓保存失败：${error.message}`);
    else {
      setHoldings(current => [...current.filter(row => row.fund_code !== fund.code), data]);
      setNotice(`${fund.name} 持仓已保存。`);
    }
    setBusy(false);
  }

  async function deleteHolding(fund) {
    if (!supabase || !session) return;
    setBusy(true); setNotice("");
    const { error } = await supabase.from("fund_holdings").delete()
      .eq("user_id", session.user.id).eq("fund_code", fund.code);
    if (error) setNotice(`删除持仓失败：${error.message}`);
    else {
      setHoldings(current => current.filter(row => row.fund_code !== fund.code));
      setHoldingDrafts(current => { const next = { ...current }; delete next[fund.code]; return next; });
      setNotice(`${fund.name} 持仓记录已删除。`);
    }
    setBusy(false);
  }

  async function saveSavings(e) {
    e.preventDefault();
    if (!supabase || !session) return;
    setBusy(true); setNotice("");
    const rows = ACCOUNTS.map(account => ({
      user_id: session.user.id, month: `${month}-01`, account,
      balance: Number(balances[account] || 0)
    }));
    const { error } = await supabase.from("savings_snapshots").upsert(rows, { onConflict: "user_id,month,account" });
    setNotice(error ? error.message : "本月余额已保存");
    await loadData(); setBusy(false);
  }
  const configMissing = !supabase;

  if (configMissing) return <main className="shell"><header className="top"><div className="brand"><div className="logo"><Wallet /></div><div><b>My Wealth</b><small>个人财富管理系统</small></div></div><span className="pill">MVP · 初始版本</span></header><section className="hero"><p className="eyebrow">YOUR PRIVATE FINANCE DASHBOARD</p><h1>让每一份资产，<em>都有迹可循。</em></h1><p className="muted">储蓄快照、基金净值与收益分析，集中管理。</p></section><div className="notice">当前是前端预览状态。配置 Supabase 项目地址和 anon key，并执行 supabase/schema.sql 后，即可启用登录与数据保存。</div><DashboardPreview /></main>;

  if (!session) return <main className="auth-wrap"><div className="auth-card"><div className="logo"><Wallet /></div><h1>My Wealth</h1><p className="muted">登录后查看你的私人资产数据</p><form onSubmit={signIn}><label>邮箱<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required /></label><label>密码<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength="6" /></label><button disabled={busy} className="primary"><LogIn size={16}/> 登录</button></form><button className="ghost full" onClick={signUp} disabled={busy}>创建账户</button>{notice && <p className="notice">{notice}</p>}</div></main>;

  return <main className="shell">
    <header className="top"><div className="brand"><div className="logo"><Wallet /></div><div><b>My Wealth</b><small>个人财富管理系统</small></div></div><div className="user"><span>{session.user.email}</span><button className="icon-btn" onClick={()=>supabase.auth.signOut()} title="退出"><LogOut size={17}/></button></div></header>
    <section className="hero"><p className="eyebrow">YOUR PRIVATE FINANCE DASHBOARD</p><h1>让每一份资产，<em>都有迹可循。</em></h1><p className="muted">记录储蓄变化，追踪基金净值，逐步建立自己的投资纪律。</p></section>
    <nav className="tabs">{[["overview","总览"],["savings","储蓄管理"],["funds","基金分析"],["holdings","基金持仓"]].map(([k,v])=><button className={tab===k?"active":""} onClick={()=>setTab(k)} key={k}>{v}</button>)}</nav>
    {notice && <div className="notice">{notice}</div>}
    {tab==="overview" && <><div className="metrics"><Metric icon={<Wallet/>} label="本月储蓄余额" value={money(total)} hint={`${month} 月度快照`}/><Metric icon={<TrendingUp/>} label="跟踪基金" value="3 只" hint="历史净值与区间收益持续更新"/><Metric icon={<Landmark/>} label="已记录账户" value={`${monthRows.length} / 3`} hint="理财通 · 支付宝 · 招行卡"/></div><section className="panel"><div className="panel-head"><div><h2>基金净值走势</h2><p className="muted">基金分析中可分别查看单只基金的完整历史与收益指标。</p></div><button className="ghost" onClick={()=>{setTab("funds");loadData();}}><TrendingUp size={15}/> 查看基金分析</button></div></section></>}
    {tab==="savings" && <section className="panel"><div className="panel-head"><div><h2>月度储蓄快照</h2><p className="muted">每月录入三个账户的月末余额。</p></div><input className="month" type="month" value={month} onChange={e=>setMonth(e.target.value)}/></div><form className="balance-form" onSubmit={saveSavings}>{ACCOUNTS.map(a=><label key={a}>{a}<input type="number" min="0" step="0.01" placeholder="请输入余额（元）" value={balances[a]} onChange={e=>setBalances({...balances,[a]:e.target.value})}/></label>)}<button className="primary" disabled={busy}><Plus size={16}/> 保存本月余额</button></form><div className="total-row"><span>本月合计</span><b>{money(total)}</b></div><div className="history"><h3>历史记录</h3>{savings.map(x=><div className="history-row" key={x.id}><span>{x.month} · {x.account}</span><b>{money(x.balance)}</b></div>)}</div></section>}
    {tab==="holdings" && <section className="fund-analysis">
      <section className="panel">
        <div className="panel-head"><div><h2>当前基金持仓</h2><p className="muted">只需录入当前持有份额。保存时系统按最近一个交易日的单位净值计算起始市值，从这个时点开始跟踪后续盈亏。</p></div><button className="ghost" onClick={loadData} disabled={busy}><RefreshCw size={15}/> {busy?"读取中":"刷新数据"}</button></div>
        <div className="holding-grid">{FUNDS.map(fund => {
          const saved = holdings.find(row => row.fund_code === fund.code);
          const draft = holdingDrafts[fund.code] || { shares: saved ? String(saved.shares) : "" };
          const nav = latestNavs.find(row => row.code === fund.code)?.latest;
          const draftShares = Number(draft.shares);
          const previewValue = nav && Number.isFinite(draftShares) && draftShares > 0 ? draftShares * Number(nav.unit_nav) : null;
          const hasBaseline = saved && Number(saved.baseline_nav) > 0 && Number(saved.baseline_value) >= 0;
          const currentValue = nav && saved ? Number(saved.shares) * Number(nav.unit_nav) : null;
          const profit = hasBaseline && currentValue != null ? currentValue - Number(saved.baseline_value) : null;
          const profitRate = hasBaseline && Number(saved.baseline_value) > 0 && profit != null ? profit / Number(saved.baseline_value) : null;
          return <article className="fund-card holding-card" key={fund.code}>
            <div className="fund-head"><span className="fund-symbol">{fund.code}</span><span className="pill">{fund.category}</span></div>
            <h3>{fund.name}</h3>
            <div className="holding-summary">
              <div><span>当前持仓市值</span><b>{currentValue == null ? "尚未录入" : money(currentValue)}</b></div>
              <div><span>持仓以来盈亏</span><b className={profit == null ? "neutral" : profit >= 0 ? "positive" : "negative"}>{profit == null ? (saved ? "需重新建立基准" : "—") : money(profit)}</b></div>
              <div><span>持仓以来收益率</span><b className={profitRate == null ? "neutral" : profitRate >= 0 ? "positive" : "negative"}>{profitRate == null ? "—" : percent(profitRate)}</b></div>
              <div><span>最新单位净值</span><b>{nav ? Number(nav.unit_nav).toFixed(4) : "等待净值"}</b></div>
            </div>
            <form className="holding-form" onSubmit={event => saveHolding(fund, event)}>
              <label>当前持有份额（份）<input type="number" min="0.000001" step="0.000001" value={draft.shares || ""} onChange={event => updateHoldingDraft(fund.code, "shares", event.target.value)} placeholder="例如 1250.500000" required /></label>
              <div className="holding-preview"><span>按最新净值估算的当前市值</span><b>{previewValue == null ? "输入份额后自动计算" : money(previewValue)}</b><small>{nav ? `单位净值 ${Number(nav.unit_nav).toFixed(4)} · 净值日期 ${nav.nav_date}` : "暂无可用净值"}</small></div>
              <div className="holding-actions"><button className="primary" disabled={busy || !nav}><Plus size={15}/> {saved ? "保存并重设跟踪起点" : "保存并开始跟踪"}</button>{saved && <button type="button" className="ghost" onClick={() => deleteHolding(fund)} disabled={busy}>删除记录</button>}</div>
            </form>
            {saved && <p className="muted holding-date">{hasBaseline ? `跟踪起点：${saved.as_of_date} · 起始净值 ${Number(saved.baseline_nav).toFixed(4)} · 起始市值 ${money(saved.baseline_value)}` : "这是旧版持仓记录，请重新保存份额以建立新的收益跟踪起点。"}</p>}
          </article>;
        })}</div>
      </section>
      <div className="method-note"><p><b>收益计算说明</b></p><p>保存持仓时，以最近一个交易日的单位净值作为起始净值，起始市值 = 当前份额 × 起始净值。之后持仓以来盈亏 = 当前份额 × 最新单位净值 − 起始市值；持仓以来收益率 = 持仓以来盈亏 ÷ 起始市值。每次重新保存份额都会重设跟踪起点。当前版本按单位净值变化计算，尚未把现金分红、追加买入、赎回和费用纳入个人收益；发生这些情况时，需要后续增加相应记录，才能准确反映完整账户收益。</p></div>
    </section>}
    {tab==="funds" && <section className="fund-analysis">
      <div className="fund-grid">{latestNavs.map(f=><article className="fund-card" key={f.code}><div className="fund-head"><span className="fund-symbol">{f.code}</span><span className="pill">{f.category}</span></div><h3>{f.name}</h3><p className="muted fund-profile">{f.profile}</p><div className="fund-value">{f.latest ? Number(f.latest.unit_nav).toFixed(4) : "等待数据"}</div><p className="muted">{f.latest ? `最新净值日期：${f.latest.nav_date}` : "历史净值尚未导入"}</p><div className="fund-foot"><span>历史数据点</span><b>{f.rows.length.toLocaleString("zh-CN")}</b></div><div className="fund-card-return"><span>近一月</span><b className={f.analysis.metrics?.month >= 0 ? "positive" : "negative"}>{percent(f.analysis.metrics?.month)}</b></div><button className={selectedFund===f.code?"fund-select selected":"fund-select"} onClick={()=>setSelectedFund(f.code)}>{selectedFund===f.code?"正在查看":"查看详细分析"}</button></article>)}</div>
      {activeFund && <section className="panel fund-detail">
        <div className="panel-head"><div><p className="eyebrow">FUND PERFORMANCE</p><h2>{activeFund.name} · {activeFund.code}</h2><p className="muted">{activeAnalysis?.basis || "暂无净值数据"} 统计截止：{activeAnalysis?.metrics?.latestDate || "—"}</p><p className="muted">基金分类：{activeFund.category}；缺失日涨幅补算 {activeFund.inferredCount} 条</p></div><button className="ghost" onClick={loadData} disabled={busy}><RefreshCw size={15}/> {busy?"读取中":"刷新数据"}</button></div>
        {activeAnalysis?.metrics ? <>
          <div className="performance-grid">
            <PerformanceMetric label="近一周" value={activeAnalysis.metrics.week}/>
            <PerformanceMetric label="近一月" value={activeAnalysis.metrics.month}/>
            <PerformanceMetric label="年初至今" value={activeAnalysis.metrics.ytd}/>
            <PerformanceMetric label="近一年" value={activeAnalysis.metrics.year}/>
            <PerformanceMetric label="数据区间累计" value={activeAnalysis.metrics.totalReturn}/>
            <PerformanceMetric label="年化收益（参考）" value={activeAnalysis.metrics.annualized}/>
            <PerformanceMetric label="最大回撤" value={activeAnalysis.metrics.maxDrawdown} inverse/>
          </div>
          <div className="chart-section-head"><div><h3>历史收益走势</h3><p className="muted">图表从所选区间的起点 100 开始，展示之后实际涨跌；不是基金净值金额。</p></div><div className="range-switch">{[["1M","1个月"],["3M","3个月"],["1Y","1年"],["ALL","全部"]].map(([key,label])=><button key={key} className={chartRange===key?"active":""} onClick={()=>setChartRange(key)}>{label}</button>)}</div></div>
          {chartResult.complete ? <div className="chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}><CartesianGrid strokeDasharray="3 3" stroke="#263247"/><XAxis dataKey="date" tick={{fill:"#8d9bb1",fontSize:11}} minTickGap={35}/><YAxis tick={{fill:"#8d9bb1",fontSize:11}} domain={["auto","auto"]}/><Tooltip contentStyle={{background:"#101a2b",border:"1px solid #263247",borderRadius:12}} formatter={value=>[`${Number(value).toFixed(2)}`,"区间指数"]}/><Line type="monotone" dataKey="indexedNav" name="区间指数" stroke="#75d6b0" dot={false} strokeWidth={2}/></LineChart></ResponsiveContainer></div> : <div className="method-note">所选走势图区间内存在缺失的每日涨跌幅，因此暂不绘制这段收益曲线；其他数据完整的区间仍可正常查看。</div>}
          <div className="data-footnote">数据区间：{activeAnalysis.metrics.firstDate} 至 {activeAnalysis.metrics.latestDate}，共 {activeAnalysis.metrics.count.toLocaleString("zh-CN")} 个交易日净值记录。原始每日涨跌幅缺失时，仅在前后累计净值及前一交易日单位净值齐全的情况下，按“前一日单位净值 + 当日累计净值变动”反推当日含分红收益；无法可靠反推的日期仍标记为数据不足。当前基金有 {activeFund.inferredCount} 条此类补算记录。近一周、近一月和近一年均以截止日前对应日期为参照，取当日或之前最近一个有净值的交易日作为起点，再把之后每日涨跌幅连续相乘。计算以数据源提供的每日涨跌幅为准；如果数据源没有完整反映某次分红，仍需补充分红数据，不能把当前结果说成已完整包含所有分红。年化收益只是把整个数据区间的收益折算成年化后的参考数字，不代表实际每年都能获得这个收益。以上是基金本身的表现，不是你的个人账户收益；个人实际赚亏还需结合买入卖出、持有份额、费用和分红记录计算。</div>
        </> : <div className="method-note"><p>{activeAnalysis?.basis || "暂时没有足够的净值数据用于计算。"}</p><p>为避免用不完整数据得出误导性结果，当前暂不计算收益。请稍后刷新数据。</p></div>}
      </section>}
    </section>}
    <footer>My Wealth · 个人使用 · 数据仅供记录与分析，不构成投资建议</footer>
  </main>;
}

function Metric({icon,label,value,hint}) { return <article className="metric"><div className="metric-icon">{icon}</div><p>{label}</p><strong>{value}</strong><small>{hint}</small></article>; }
function PerformanceMetric({label,value,inverse=false,neutralValue=false}) {
  const valid = value != null && Number.isFinite(value);
  const positive = valid && (inverse ? value >= 0 : value >= 0);
  const tone = !valid || neutralValue ? "neutral" : positive ? "positive" : "negative";
  return <article className="performance-metric"><span>{label}</span><strong className={tone}>{valid ? percent(value) : "数据不足"}</strong></article>;
}
function DashboardPreview(){return <div className="metrics"><Metric icon={<Wallet/>} label="储蓄账户" value="3 个" hint="理财通 · 支付宝 · 招行卡"/><Metric icon={<TrendingUp/>} label="跟踪基金" value="3 只" hint="周度 / 月度收益分析"/><Metric icon={<Landmark/>} label="数据策略" value="历史留存" hint="净值更新与收益计算"/></div>;}
