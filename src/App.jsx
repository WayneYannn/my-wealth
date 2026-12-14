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
const money = n => new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 2 }).format(Number(n || 0));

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

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => listener.subscription.unsubscribe();
  }, []);

  async function loadData() {
    if (!supabase || !session) return;
    const [s, n] = await Promise.all([
      supabase.from("savings_snapshots").select("*").order("month", { ascending: false }),
      supabase.from("fund_navs").select("*").in("fund_code", FUNDS.map(f => f.code)).order("nav_date", { ascending: true }).limit(1500)
    ]);
    if (!s.error) setSavings(s.data || []);
    if (!n.error) setNavs(n.data || []);
  }
  useEffect(() => { loadData(); }, [session]);

  const monthRows = savings.filter(x => String(x.month).startsWith(month));
  const total = monthRows.reduce((sum, x) => sum + Number(x.balance), 0);
  const latestNavs = FUNDS.map(f => {
    const rows = navs.filter(n => n.fund_code === f.code);
    return { ...f, latest: rows.at(-1), rows };
  });
  const chartData = useMemo(() => {
    const grouped = {};
    navs.forEach(n => {
      grouped[n.nav_date] ||= { date: n.nav_date };
      grouped[n.nav_date][n.fund_code] = Number(n.unit_nav);
    });
    return Object.values(grouped).slice(-90);
  }, [navs]);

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
    {tab==="overview" && <><div className="metrics"><Metric icon={<Wallet/>} label="本月储蓄余额" value={money(total)} hint={`${month} 月度快照`}/><Metric icon={<TrendingUp/>} label="跟踪基金" value="3 只" hint="历史净值自动更新后展示收益"/><Metric icon={<Landmark/>} label="已记录账户" value={`${monthRows.length} / 3`} hint="理财通 · 支付宝 · 招行卡"/></div><section className="panel"><div className="panel-head"><div><h2>基金净值走势</h2><p className="muted">最近 90 个有效净值日期；各基金净值量纲不同，建议在单只基金详情中比较收益。</p></div><button className="ghost" onClick={loadData}><RefreshCw size={15}/> 刷新</button></div><div className="chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}><CartesianGrid strokeDasharray="3 3" stroke="#263247"/><XAxis dataKey="date" tick={{fill:"#8d9bb1",fontSize:11}} minTickGap={35}/><YAxis tick={{fill:"#8d9bb1",fontSize:11}}/><Tooltip contentStyle={{background:"#101a2b",border:"1px solid #263247",borderRadius:12}}/><Line dataKey="400030" name="400030" stroke="#75d6b0" dot={false}/><Line dataKey="022184" name="022184" stroke="#8ca8ff" dot={false}/><Line dataKey="000218" name="000218" stroke="#f2bd75" dot={false}/></LineChart></ResponsiveContainer></div></section></>}
    {tab==="savings" && <section className="panel"><div className="panel-head"><div><h2>月度储蓄快照</h2><p className="muted">每月录入三个账户的月末余额。</p></div><input className="month" type="month" value={month} onChange={e=>setMonth(e.target.value)}/></div><form className="balance-form" onSubmit={saveSavings}>{ACCOUNTS.map(a=><label key={a}>{a}<input type="number" min="0" step="0.01" placeholder="请输入余额（元）" value={balances[a]} onChange={e=>setBalances({...balances,[a]:e.target.value})}/></label>)}<button className="primary" disabled={busy}><Plus size={16}/> 保存本月余额</button></form><div className="total-row"><span>本月合计</span><b>{money(total)}</b></div><div className="history"><h3>历史记录</h3>{savings.map(x=><div className="history-row" key={x.id}><span>{x.month} · {x.account}</span><b>{money(x.balance)}</b></div>)}</div></section>}
    {tab==="funds" && <section className="fund-grid">{latestNavs.map(f=><article className="fund-card" key={f.code}><div className="fund-head"><span className="fund-symbol">{f.code}</span><span className="pill">净值跟踪</span></div><h3>{f.name}</h3><div className="fund-value">{f.latest ? Number(f.latest.unit_nav).toFixed(4) : "等待数据"}</div><p className="muted">{f.latest ? `最新净值日期：${f.latest.nav_date}` : "历史净值尚未导入"}</p><div className="fund-foot"><span>历史数据点</span><b>{f.rows.length}</b></div></article>)}</section>}
    <footer>My Wealth · 个人使用 · 数据仅供记录与分析，不构成投资建议</footer>
  </main>;
}

function Metric({icon,label,value,hint}) { return <article className="metric"><div className="metric-icon">{icon}</div><p>{label}</p><strong>{value}</strong><small>{hint}</small></article>; }
function DashboardPreview(){return <div className="metrics"><Metric icon={<Wallet/>} label="储蓄账户" value="3 个" hint="理财通 · 支付宝 · 招行卡"/><Metric icon={<TrendingUp/>} label="跟踪基金" value="3 只" hint="周度 / 月度收益分析"/><Metric icon={<Landmark/>} label="数据策略" value="历史留存" hint="净值更新与收益计算"/></div>;}
