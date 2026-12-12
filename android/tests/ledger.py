"""Run production SQL against native SQLite without an Android device."""
import re
from pathlib import Path
import sqlite3
src = (Path(__file__).parent.parent / 'src/Ledger.java').read_text()
schema,select,insert,prune,update = re.findall(r'"((?:CREATE TABLE sessions|SELECT bucket|INSERT INTO sessions|DELETE FROM sessions|UPDATE sessions)[^"]+)"',src)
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
# Simulate upgrading an existing statistics database, keeping its history.
db.execute(insert,[1])
db.execute(re.search(r'"(CREATE TABLE feed[^"]+)"',src)[1])
db.execute(re.search(r'"(CREATE INDEX feed[^"]+)"',src)[1])
assert db.execute(select).fetchone()[0]==1
put=re.search(r'"(INSERT INTO feed[^"]+)"',src)[1]
for i,t in [(1,10),(1,100),(1,150),(2,200)]:
    db.execute(put,(i,t,5,b'ciphertext'))
purge=re.search(r'"(stamp<=\? OR session[^"]+)"',src)[1]
db.execute('DELETE FROM feed WHERE '+purge,(10,))
get=re.search(r'"(SELECT stamp,offsetSec,body[^"]+)"',src)[1]
assert [r[0] for r in db.execute(get,(1,))]==[100,150]
assert db.execute(get,(2,)).fetchall()==[]
assert db.execute(select.replace(" ORDER BY"," WHERE id=? ORDER BY"),(1,)).fetchone()[0]==1
print("Upgrade, expiry and session selection passed")
