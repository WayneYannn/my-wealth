import React, { useEffect, useMemo, useState } from "react";
import { Wallet, TrendingUp, Landmark, Plus, RefreshCw, LogIn, LogOut } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { supabase } from "./lib/supabase";

const FUNDS = [
  { code: "400030", name: "基金 400030" },
  { code: "022184", name: "基金 022184" },
  { code: "000218", name: "基金 000218" }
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

function getPerformanceSeries(rows) {
  // Eastmoney JZZZL is a percentage value (for example, 0.12 means 0.12%).
  // Compound daily returns to build a reinvested-return index. Do not divide
  // accumulated NAV values: accumulated NAV adds historical cash distributions
  // to unit NAV and its ratio is not a valid percentage return.
  const hasCompleteDailyReturns = rows.length > 1 &&
    rows.slice(1).every(row => row.daily_return != null && Number.isFinite(Number(row.daily_return)));
  if (hasCompleteDailyReturns) {
    let index = 1;
    const values = rows.map((row, i) => {
      if (i > 0) index *= 1 + Number(row.daily_return) / 100;
      return { ...row, performanceNav: index };
    });
    return {
      basis: "日涨幅连乘口径（东方财富历史日增长率；分红影响按来源日涨幅处理）",
      values
    };
  }

  // If the source's daily-return series is incomplete, avoid pretending that
  // accumulated NAV is a total-return index. Fall back to unit NAV and label it.
  return {
    basis: "单位净值口径（部分日涨幅缺失，分红影响可能未完整反映）",
    values: rows.map(row => ({
      ...row,
      performanceNav: Number(row.unit_nav)
    })).filter(row => row.performanceNav > 0)
  };
}

function periodReturn(values, targetDate) {
  if (values.length < 2) return null;
  const latest = values[values.length - 1];
  let baseline = null;
  for (const row of values) {
    if (row.nav_date <= targetDate) baseline = row;
    else break;
  }
  if (!baseline || baseline.nav_date === latest.nav_date || baseline.performanceNav <= 0) return null;
  return latest.performanceNav / baseline.performanceNav - 1;
}

function analyzeFund(rows) {
  const { basis, values } = getPerformanceSeries(rows);
  if (!values.length) return { basis, values, metrics: null };
  const first = values[0];
  const latest = values[values.length - 1];
  const lastDate = latest.nav_date;
  const ytdBaselineDate = `${lastDate.slice(0, 4)}-01-01`;
  const elapsedDays = Math.max(1, daysBetween(first.nav_date, lastDate));
  const totalReturn = latest.performanceNav / first.performanceNav - 1;
  const annualized = elapsedDays >= 365
    ? Math.pow(latest.performanceNav / first.performanceNav, 365.25 / elapsedDays) - 1
    : null;

  let peak = values[0].performanceNav;
  let maxDrawdown = 0;
  const dailyReturns = [];
  for (let i = 0; i < values.length; i++) {
    const value = values[i].performanceNav;
    peak = Math.max(peak, value);
    maxDrawdown = Math.min(maxDrawdown, value / peak - 1);
    if (i > 0) {
      const previous = values[i - 1].performanceNav;
      if (previous > 0) dailyReturns.push(value / previous - 1);
    }
  }
  const avg = dailyReturns.length ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length : 0;
  const variance = dailyReturns.length > 1
    ? dailyReturns.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (dailyReturns.length - 1)
    : null;
  const annualizedVolatility = variance == null ? null : Math.sqrt(variance) * Math.sqrt(250);

  return {
    basis,
    values,
    metrics: {
      week: periodReturn(values, shiftDate(lastDate, -7)),
      month: periodReturn(values, shiftMonth(lastDate, -1)),
      ytd: periodReturn(values, ytdBaselineDate),
      year: periodReturn(values, shiftDate(shiftMonth(lastDate, -12), 0)),
      totalReturn,
      annualized,
      maxDrawdown,
      annualizedVolatility,
      latestDate: lastDate,
      firstDate: first.nav_date,
      latestUnitNav: Number(latest.unit_nav),
      count: values.length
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
    const rows = navs.filter(n => n.fund_code === f.code);
    const analysis = analyzeFund(rows);
    return { ...f, latest: rows.at(-1), rows, analysis };
  });
  const activeFund = latestNavs.find(f => f.code === selectedFund) || latestNavs[0];
  const activeAnalysis = activeFund?.analysis;
  const chartData = useMemo(() => {
    if (!activeAnalysis?.values?.length) return [];
    const latestDate = activeAnalysis.values.at(-1).nav_date;
    const cutoff = chartRange === "1M" ? shiftMonth(latestDate, -1)
      : chartRange === "3M" ? shiftMonth(latestDate, -3)
      : chartRange === "1Y" ? shiftMonth(latestDate, -12) : "0000-01-01";
    const visible = activeAnalysis.values.filter(row => row.nav_date >= cutoff);
    const start = visible[0]?.performanceNav || 1;
    return visible.map(row => ({
      date: row.nav_date,
      indexedNav: Number((row.performanceNav / start * 100).toFixed(3))
    }));
  }, [activeAnalysis, chartRange]);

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
    <nav className="tabs">{[["overview","总览"],["savings","储蓄管理"],["funds","基金分析"]].map(([k,v])=><button className={tab===k?"active":""} onClick={()=>setTab(k)} key={k}>{v}</button>)}</nav>
    {notice && <div className="notice">{notice}</div>}
    {tab==="overview" && <><div className="metrics"><Metric icon={<Wallet/>} label="本月储蓄余额" value={money(total)} hint={`${month} 月度快照`}/><Metric icon={<TrendingUp/>} label="跟踪基金" value="3 只" hint="历史净值与区间收益持续更新"/><Metric icon={<Landmark/>} label="已记录账户" value={`${monthRows.length} / 3`} hint="理财通 · 支付宝 · 招行卡"/></div><section className="panel"><div className="panel-head"><div><h2>基金净值走势</h2><p className="muted">基金分析中可分别查看单只基金的完整历史与收益指标。</p></div><button className="ghost" onClick={()=>{setTab("funds");loadData();}}><TrendingUp size={15}/> 查看基金分析</button></div></section></>}
    {tab==="savings" && <section className="panel"><div className="panel-head"><div><h2>月度储蓄快照</h2><p className="muted">每月录入三个账户的月末余额。</p></div><input className="month" type="month" value={month} onChange={e=>setMonth(e.target.value)}/></div><form className="balance-form" onSubmit={saveSavings}>{ACCOUNTS.map(a=><label key={a}>{a}<input type="number" min="0" step="0.01" placeholder="请输入余额（元）" value={balances[a]} onChange={e=>setBalances({...balances,[a]:e.target.value})}/></label>)}<button className="primary" disabled={busy}><Plus size={16}/> 保存本月余额</button></form><div className="total-row"><span>本月合计</span><b>{money(total)}</b></div><div className="history"><h3>历史记录</h3>{savings.map(x=><div className="history-row" key={x.id}><span>{x.month} · {x.account}</span><b>{money(x.balance)}</b></div>)}</div></section>}
    {tab==="funds" && <section className="fund-analysis">
      <div className="fund-grid">{latestNavs.map(f=><article className="fund-card" key={f.code}><div className="fund-head"><span className="fund-symbol">{f.code}</span><span className="pill">净值跟踪</span></div><h3>{f.name}</h3><div className="fund-value">{f.latest ? Number(f.latest.unit_nav).toFixed(4) : "等待数据"}</div><p className="muted">{f.latest ? `最新净值日期：${f.latest.nav_date}` : "历史净值尚未导入"}</p><div className="fund-foot"><span>历史数据点</span><b>{f.rows.length.toLocaleString("zh-CN")}</b></div><div className="fund-card-return"><span>近一月</span><b className={f.analysis.metrics?.month >= 0 ? "positive" : "negative"}>{percent(f.analysis.metrics?.month)}</b></div><button className={selectedFund===f.code?"fund-select selected":"fund-select"} onClick={()=>setSelectedFund(f.code)}>{selectedFund===f.code?"正在查看":"查看详细分析"}</button></article>)}</div>
      {activeFund && <section className="panel fund-detail">
        <div className="panel-head"><div><p className="eyebrow">FUND PERFORMANCE</p><h2>{activeFund.name} · {activeFund.code}</h2><p className="muted">{activeAnalysis?.basis || "暂无净值数据"}；统计截止 {activeAnalysis?.metrics?.latestDate || "—"}</p></div><button className="ghost" onClick={loadData} disabled={busy}><RefreshCw size={15}/> {busy?"读取中":"刷新数据"}</button></div>
        {activeAnalysis?.metrics ? <>
          <div className="performance-grid">
            <PerformanceMetric label="近一周" value={activeAnalysis.metrics.week}/>
            <PerformanceMetric label="近一月" value={activeAnalysis.metrics.month}/>
            <PerformanceMetric label="年初至今" value={activeAnalysis.metrics.ytd}/>
            <PerformanceMetric label="近一年" value={activeAnalysis.metrics.year}/>
            <PerformanceMetric label="数据区间累计" value={activeAnalysis.metrics.totalReturn}/>
            <PerformanceMetric label="年化收益率" value={activeAnalysis.metrics.annualized}/>
            <PerformanceMetric label="最大回撤" value={activeAnalysis.metrics.maxDrawdown} inverse/>
            <PerformanceMetric label="年化波动率" value={activeAnalysis.metrics.annualizedVolatility} neutralValue/>
          </div>
          <div className="chart-section-head"><div><h3>历史收益走势</h3><p className="muted">区间起点归一化为 100，反映区间涨跌幅，不同基金可横向比较；收益序列优先使用日涨幅连乘。</p></div><div className="range-switch">{[["1M","1个月"],["3M","3个月"],["1Y","1年"],["ALL","全部"]].map(([key,label])=><button key={key} className={chartRange===key?"active":""} onClick={()=>setChartRange(key)}>{label}</button>)}</div></div>
          <div className="chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}><CartesianGrid strokeDasharray="3 3" stroke="#263247"/><XAxis dataKey="date" tick={{fill:"#8d9bb1",fontSize:11}} minTickGap={35}/><YAxis tick={{fill:"#8d9bb1",fontSize:11}} domain={["auto","auto"]}/><Tooltip contentStyle={{background:"#101a2b",border:"1px solid #263247",borderRadius:12}} formatter={value=>[`${Number(value).toFixed(2)}`,"区间指数"]}/><Line type="monotone" dataKey="indexedNav" name="区间指数" stroke="#75d6b0" dot={false} strokeWidth={2}/></LineChart></ResponsiveContainer></div>
          <div className="data-footnote">数据区间：{activeAnalysis.metrics.firstDate} 至 {activeAnalysis.metrics.latestDate} · {activeAnalysis.metrics.count.toLocaleString("zh-CN")} 个有效净值点。年化收益按实际日历天数折算；年化波动率按每日收益率标准差 × √250 估算。基金净值表现不等于个人持仓收益。</div>
        </> : <p className="muted">暂时没有足够的净值数据用于计算。</p>}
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
  return <article className="performance-metric"><span>{label}</span><strong className={tone}>{percent(value)}</strong></article>;
}
function DashboardPreview(){return <div className="metrics"><Metric icon={<Wallet/>} label="储蓄账户" value="3 个" hint="理财通 · 支付宝 · 招行卡"/><Metric icon={<TrendingUp/>} label="跟踪基金" value="3 只" hint="周度 / 月度收益分析"/><Metric icon={<Landmark/>} label="数据策略" value="历史留存" hint="净值更新与收益计算"/></div>;}
