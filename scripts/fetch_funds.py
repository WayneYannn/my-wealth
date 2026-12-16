"""Fetch complete historical fund NAV data and upsert it into Supabase."""
import math
import os
import time
import requests
from datetime import datetime
from supabase import create_client

CODES = ["400030", "022184", "000218"]
BASE = "https://api.fund.eastmoney.com/f10/lsjz"
PAGE_SIZE = 20
UPSERT_BATCH_SIZE = 500


def optional_float(value):
    """Parse optional API numbers; Eastmoney may use em dashes for missing values."""
    if value is None:
        return None
    text_value = str(value).strip().replace(",", "")
    if not text_value or text_value in {"-", "—", "--", "暂无"}:
        return None
    try:
        return float(text_value)
    except (TypeError, ValueError):
        return None


def fetch(code):
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Referer": f"https://fundf10.eastmoney.com/jjjz_{code}.html",
        "Accept": "application/json, text/plain, */*",
    }
    rows = []
    total_count = None
    total_pages = None

    with requests.Session() as session:
        session.headers.update(headers)
        page = 1
        while total_pages is None or page <= total_pages:
            params = {
                "fundCode": code,
                "pageIndex": page,
                "pageSize": PAGE_SIZE,
                "startDate": "",
                "endDate": "",
                "_": int(time.time() * 1000),
            }
            response = session.get(BASE, params=params, timeout=30)
            response.raise_for_status()
            result = response.json()
            payload = result.get("Data") or {}

            if result.get("ErrCode") not in (None, 0, "0"):
                raise RuntimeError(
                    f"{code}: Eastmoney API error {result.get('ErrCode')}: "
                    f"{result.get('ErrMsg')}"
                )

            batch = payload.get("LSJZList") or []

            if page == 1:
                # Eastmoney returns TotalCount at the top level, alongside Data,
                # not inside Data. Keep the nested fallback for response variants.
                raw_total = result.get("TotalCount")
                if raw_total is None:
                    raw_total = payload.get("TotalCount")
                if raw_total is None:
                    raise RuntimeError(
                        f"{code}: API response has no TotalCount. "
                        f"Top-level keys: {list(result.keys())}; "
                        f"Data keys: {list(payload.keys())}"
                    )
                total_count = int(raw_total)
                total_pages = math.ceil(total_count / PAGE_SIZE) if total_count else 0
                print(f"{code}: API reports {total_count} historical NAV rows "
                      f"across {total_pages} pages")

            if not batch:
                if page <= total_pages:
                    raise RuntimeError(
                        f"{code}: page {page}/{total_pages} is empty before "
                        "the reported history is complete."
                    )
                break

            for item in batch:
                date, nav = item.get("FSRQ"), item.get("DWJZ")
                if not date or not nav:
                    continue
                try:
                    rows.append({
                        "fund_code": code,
                        "nav_date": datetime.strptime(date, "%Y-%m-%d").date().isoformat(),
                        "unit_nav": float(nav),
                        "accumulated_nav": optional_float(item.get("LJJZ")),
                        "daily_return": optional_float(item.get("JZZZL")),
                        "source": "eastmoney",
                    })
                except (ValueError, TypeError):
                    continue

            print(f"{code}: fetched page {page}/{total_pages}, "
                  f"{len(rows)} valid rows so far")
            page += 1
            if page <= total_pages:
                time.sleep(0.35)

    if total_count and not rows:
        raise RuntimeError(f"{code}: API reported {total_count} rows but no valid NAV rows were parsed.")

    # The endpoint caps responses at 20 rows even when a larger pageSize is requested.
    # Fail closed if the number of unique dates does not match the API total.
    unique_dates = {row["nav_date"] for row in rows}
    if total_count is not None and len(unique_dates) != total_count:
        raise RuntimeError(
            f"{code}: incomplete history: API reports {total_count} rows, "
            f"but only {len(unique_dates)} unique NAV dates were parsed. "
            "Nothing for this fund was uploaded; check pagination/API response."
        )
    return rows


def main():
    url, key = os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    db = create_client(url, key)

    watchlist = db.table("fund_watchlist").select("fund_code").execute().data or []
    codes = sorted({row["fund_code"] for row in watchlist if row.get("fund_code")})
    if not codes:
        codes = CODES  # Bootstrap the original three funds before the first user login.
    print(f"Updating NAV for {len(codes)} unique funds: {', '.join(codes)}")

    for code in codes:
        data = fetch(code)
        for start in range(0, len(data), UPSERT_BATCH_SIZE):
            batch = data[start:start + UPSERT_BATCH_SIZE]
            db.table("fund_navs").upsert(
                batch, on_conflict="fund_code,nav_date"
            ).execute()
        dates = [row["nav_date"] for row in data]
        print(
            f"{code}: upserted {len(data)} NAV rows; "
            f"date range {min(dates) if dates else 'N/A'} to "
            f"{max(dates) if dates else 'N/A'}"
        )
        time.sleep(1)


if __name__ == "__main__":
    main()
