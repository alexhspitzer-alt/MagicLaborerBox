"""Run production SQL against native SQLite without an Android device."""
import re
from pathlib import Path
import sqlite3
src = (Path(__file__).parent.parent / 'src/Ledger.java').read_text()
schema,select,insert,prune,update = re.findall(r'"((?:CREATE TABLE|SELECT bucket|INSERT INTO|DELETE FROM|UPDATE sessions)[^"]+)"',src)
db=sqlite3.connect(':memory:')
db.execute(schema)
for i in range(35):
    key=db.execute(insert,[i*900000]).lastrowid
    db.execute(prune)
    db.execute(update,[32,4,2,3,1,2,key])
records=db.execute(select).fetchall()
assert len(records)==30 and records[0]==(34*900000,32,4,2,3,1,2) and records[-1][0]==5*900000
assert all(r[2]=='INTEGER' for r in db.execute('PRAGMA table_info(sessions)'))
db.execute('DELETE FROM sessions')
assert db.execute(select).fetchall()==[]
print('SQLite schema, retention, update, ordering and clear passed')
