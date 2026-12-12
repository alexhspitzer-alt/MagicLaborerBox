package com.magicbox.capture;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.*;
import org.json.*;

final class Ledger extends SQLiteOpenHelper {
    // One row per session. The schema and export have no free-form text fields.
    static final String SCHEMA = "CREATE TABLE sessions(id INTEGER PRIMARY KEY, bucket INTEGER, seconds INTEGER, phrases INTEGER, commitments INTEGER, reminders INTEGER, ideas INTEGER, battery INTEGER)";
    static final String SELECT = "SELECT bucket,seconds,phrases,commitments,reminders,ideas,battery FROM sessions ORDER BY id DESC LIMIT 30";
    static final String[] FIELDS = {"bucket","seconds","phrases","commitments","reminders","ideas","battery"};
    private static Ledger singleton;
    static synchronized Ledger get(Context c) {
        if (singleton == null) singleton = new Ledger(c.getApplicationContext());
        return singleton;
    }
    private Ledger(Context c) { super(c, "observations.db",null,2); }
    public void onCreate(SQLiteDatabase db) { db.execSQL(SCHEMA); createFeed(db); }
    public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion) { if(oldVersion==1) createFeed(db); }
    private void createFeed(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE feed(session INTEGER, stamp INTEGER, offsetSec INTEGER, body BLOB)");
        db.execSQL("CREATE INDEX feed_session ON feed(session,stamp)");
    }
    synchronized void purge() {
        getWritableDatabase().delete("feed","stamp<=? OR session NOT IN (SELECT id FROM sessions)",
            new String[]{Long.toString(System.currentTimeMillis()-86400000L)});
    }
    synchronized void add(long id,int offset,String text) {
        long stamp=System.currentTimeMillis();
        getWritableDatabase().execSQL("INSERT INTO feed VALUES(?,?,?,?)",
            new Object[]{id,stamp,offset,Vault.seal(text,id,stamp)});
    }
    synchronized void forget(long id) {
        getWritableDatabase().delete("feed","session=?",new String[]{Long.toString(id)});
    }
    synchronized String send(long id) {
        purge();
        try {
            JSONObject row=new JSONObject();
            String[] args={Long.toString(id)};
            try(Cursor c=getReadableDatabase().rawQuery(SELECT.replace(" ORDER BY"," WHERE id=? ORDER BY"),args)) {
                if(!c.moveToFirst()) return "[]";
                for(int i=0;i<FIELDS.length;i++) row.put(FIELDS[i],c.getLong(i));
            }
            JSONArray parts=new JSONArray();
            try(Cursor c=getReadableDatabase().rawQuery("SELECT stamp,offsetSec,body FROM feed WHERE session=? ORDER BY rowid",args)) {
                while(c.moveToNext()) parts.put(new JSONObject().put("at",c.getLong(1))
                    .put("text",Vault.open(c.getBlob(2),id,c.getLong(0))));
            }
            row.put("segments",parts);
            return new JSONArray().put(row).toString();
        } catch(Exception e) { return "[]"; }
    }
    synchronized JSONArray choices() {
        purge();
        JSONArray list=new JSONArray();
        try(Cursor c=getReadableDatabase().rawQuery("SELECT session,min(stamp),count(*) FROM feed GROUP BY session ORDER BY session DESC",null)) {
            while(c.moveToNext()) list.put(new JSONArray().put(c.getLong(0)).put(c.getLong(1)).put(c.getLong(2)));
        }
        return list;
    }
    synchronized long begin() {
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL("INSERT INTO sessions VALUES(NULL,?,0,0,0,0,0,0)",new Object[]{System.currentTimeMillis()/900000L*900000L});
        db.execSQL("DELETE FROM sessions WHERE id NOT IN (SELECT id FROM sessions ORDER BY id DESC LIMIT 30)");
        purge();
        return android.database.DatabaseUtils.longForQuery(db,"SELECT max(id) FROM sessions",null);
    }
    synchronized void save(long id,int seconds,int phrases,int commitments,int reminders,int ideas,int battery) {
        getWritableDatabase().execSQL("UPDATE sessions SET seconds=?,phrases=?,commitments=?,reminders=?,ideas=?,battery=? WHERE id=?",
                new Object[]{seconds,phrases,commitments,reminders,ideas,battery,id});
    }
    synchronized JSONArray recent() {
        JSONArray rows = new JSONArray();
        try(Cursor c = getReadableDatabase().rawQuery(SELECT,null)) {
            while(c.moveToNext()) {
                JSONObject row = new JSONObject();
                for (int i=0;i<FIELDS.length;i++) row.put(FIELDS[i],c.getLong(i));
                rows.put(row);
            }
        } catch(JSONException e) { throw new IllegalStateException(); }
        return rows;
    }
    synchronized void erase() { getWritableDatabase().delete("feed",null,null); getWritableDatabase().delete("sessions",null,null); }
}
