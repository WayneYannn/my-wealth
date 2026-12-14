# My Wealth

个人财富管理 MVP：储蓄月度快照 + 基金净值跟踪。

## 技术架构
- React + Vite：前端
- GitHub Pages：免费静态托管
- Supabase：邮箱认证、个人储蓄数据与基金净值数据库
- GitHub Actions：工作日更新基金历史净值

## 安全边界
- 本仓库为公开仓库，只存放源代码和公开基金净值。
- 真实余额、持仓、交易流水不得提交到 Git。
- 前端只使用 Supabase anon/publishable key；严禁将 service_role key 放入前端。
- 储蓄表启用 RLS，用户只能访问自己的记录。
- Actions 中的 SUPABASE_SERVICE_ROLE_KEY 必须使用 Repository Secret。

## 初始化步骤
1. 在 Supabase 创建免费项目。
2. 在 SQL Editor 执行 `supabase/schema.sql`。
3. 在仓库 Settings → Secrets and variables → Actions → Variables 添加：
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. 在 Secrets 添加：
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
5. Settings → Pages → Build and deployment 选择 GitHub Actions。
6. 推送代码后查看 Actions 的 Pages 部署任务。

## 本地运行
```bash
npm install
cp .env.example .env
npm run dev
```

## 当前范围与限制
当前版本提供储蓄月度快照、基金净值曲线、定时抓取和当前基金持仓快照。当前持仓按用户私有数据保存；历史交易流水、已实现盈亏、完整分红费用处理及止盈后的策略轮次基准尚未实现，不应把基金净值涨跌误认为个人实际收益。基金代码和基金名称需以数据源返回信息核验。