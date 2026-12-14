"""Daily fund NAV ingestion. Public data endpoint may change; validate and monitor runs."""
import os, time, requests
from datetime import datetime
from supabase import create_client

CODES = ["400030", "022184", "000218"]
BASE = "https://api.fund.eastmoney.com/f10/lsjz"

def fetch(code):
    headers = {"User-Agent": "Mozilla/5.0", "Referer": f"https://fund.eastmoney.com/{code}.html", "Accept": "application/json, text/plain, */*"}
    rows, page = [], 1
    while page <= 20:
        params = {"fundCode": code, "pageIndex": page, "pageSize": 100, "startDate": "", "endDate": "", "_": int(time.time()*1000)}
        response = requests.get(BASE, params=params, headers=headers, timeout=25)
        response.raise_for_status()
        payload = response.json().get("Data") or {}
        batch = payload.get("LSJZList") or []
        if not batch: break
        for item in batch:
            date, nav = item.get("FSRQ"), item.get("DWJZ")
            if not date or not nav: continue
            try:
                rows.append({"fund_code": code, "nav_date": datetime.strptime(date, "%Y-%m-%d").date().isoformat(),
                    "unit_nav": float(nav), "accumulated_nav": float(item["LJJZ"]) if item.get("LJJZ") else None,
                    "daily_return": float(item["JZZZL"]) if item.get("JZZZL") else None, "source": "eastmoney"})
            except (ValueError, TypeError): continue
        if page * 100 >= int(payload.get("TotalCount") or 0): break
        page += 1
        time.sleep(0.25)
    return rows

def main():
    url, key = os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    db = create_client(url, key)
    for code in CODES:
        data = fetch(code)
        if data: db.table("fund_navs").upsert(data, on_conflict="fund_code,nav_date").execute()
        print(f"{code}: upserted {len(data)} NAV rows")
        time.sleep(1)

if __name__ == "__main__": main()
