import json
import csv
import os

AUDIT_FILE = "logs/nse_audit.jsonl"
OUTPUT_CSV = "data/nse_uat_signoff_logs.csv"

def export_logs():
    if not os.path.exists(AUDIT_FILE):
        print("No audit logs found yet.")
        return

    rows = []
    with open(AUDIT_FILE, "r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            entry = json.loads(line)
            if entry.get("environment") == "UAT" and entry.get("http_status") == 200:
                rows.append({
                    "Timestamp_UTC": entry.get("timestamp_utc"),
                    "Member_ID": entry.get("member_id"),
                    "API_Endpoint": entry.get("endpoint"),
                    "HTTP_Status": entry.get("http_status"),
                    "Request_JSON": json.dumps(entry.get("request")),
                    "Response_JSON": json.dumps(entry.get("response"))
                })

    os.makedirs("data", exist_ok=True)
    with open(OUTPUT_CSV, "w", newline="", encoding="utf-8") as csvfile:
        fieldnames = ["Timestamp_UTC", "Member_ID", "API_Endpoint", "HTTP_Status", "Request_JSON", "Response_JSON"]
        writer = csv.DictWriter(csvfile, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    print(f"Exported {len(rows)} UAT test records to {OUTPUT_CSV}")

if __name__ == "__main__":
    export_logs()
