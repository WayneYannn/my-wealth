# My Wealth

个人基金研究与投资决策辅助平台。第一阶段聚焦基金净值表现、灵活基金列表和投资操作复盘。

## 第一阶段功能
- **基金总览**：按用户维护基金关注列表，可随时添加或移除，不限制基金数量。
- **基金分析**：展示最新单位净值、近一周/一月/三月/一年、今年以来、历史区间累计收益、年化收益参考、最大回撤及历史走势图。
- **投资操作与复盘**：记录买入、卖出、定投、暂停定投、加仓、减仓的日期、金额和当时判断；自动关联后续1/3/6个月基金净值表现。
- **自动净值更新**：GitHub Actions 工作日从东方财富获取关注基金的历史净值，按基金代码去重抓取。
- **第二阶段暂缓**：宏观市场趋势、机构观点追踪和行业周期研究不在本阶段范围。

## 技术架构
- React + Vite：前端
- GitHub Pages：免费静态托管
- Supabase：邮箱认证、用户私有基金列表及操作记录、公开基金净值历史
- GitHub Actions：工作日更新所有用户关注基金的历史净值

## 安全边界
- 本仓库为公开仓库，只存放源代码和公开基金净值。
- 基金关注列表和投资操作记录保存在 Supabase，并启用 RLS，用户只能访问自己的数据。
- 前端只使用 Supabase anon/publishable key；严禁将 service_role key 放入前端。
- Actions 中的 SUPABASE_SERVICE_ROLE_KEY 必须使用 Repository Secret。
- 旧储蓄快照和持仓表保留在数据库中，但第一阶段新界面不再依赖这些旧功能；不会自动删除旧数据。

## 部署配置
已配置的 GitHub Actions Variables：
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

已配置的 GitHub Actions Secrets：
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

GitHub Pages 使用 GitHub Actions 部署。

## 数据与计算说明
- 收益根据数据源每日涨跌幅逐日复合计算；缺失值仅在累计净值和前一交易日单位净值足够时尝试反推。
- 数据不足时不展示猜测收益。
- 年化收益为历史区间折算参考，不代表未来回报。
- 操作后表现衡量的是对应日期附近正式净值到后续观察期净值的变化，不等于个人账户真实盈亏，也不考虑申购赎回费用、确认份额差异或资金到账时间。
- 本项目提供研究和复盘信息，不构成投资建议。

## 初始化 / 数据库升级
在 Supabase SQL Editor 执行 `supabase/schema.sql`。脚本可重复执行，会创建第一阶段需要的 `fund_watchlist` 和 `investment_actions` 表，并保留既有储蓄、持仓及基金净值数据。

首次登录时，如果个人基金列表为空，系统会把原有三只基金（400030、022184、000218）加入关注列表。后续可在首页自行添加或移除基金。

## 本地运行
```bash
npm install
cp .env.example .env
npm run dev
```
