"""Read only application version metadata and packaged database statistics."""
import plistlib
import sqlite3
import sys

data = sys.stdin.buffer.read(8 * 1024 * 1024)
if sys.argv[1] == "plist":
    info = plistlib.loads(data)
    fields = ("CFBundleName", "CFBundleShortVersionString", "CFBundleVersion")
    values = [" ".join(str(info[k]).split())[:100] for k in fields
              if isinstance(info.get(k), (str, int))]
    if values:
        print("App bundle · " + " · ".join(values))
elif sys.argv[1] == "strings":
    import json
    table = plistlib.loads(data)
    if isinstance(table, dict):
        print(json.dumps([v for v in table.values() if isinstance(v, str) and 8 <= len(v) <= 240]))
elif sys.argv[1] == "sqlite":
    db = sqlite3.connect(":memory:")
    db.deserialize(data)
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("PRAGMA query_only=ON")
    version = db.execute("PRAGMA user_version").fetchone()[0]
    count = db.execute("SELECT count(*) FROM sqlite_schema WHERE type='table'").fetchone()[0]
    print(f"SQLite · {count} tables · schema version {version}")
