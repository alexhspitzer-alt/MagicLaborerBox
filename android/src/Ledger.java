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
    private Ledger(Context c) { super(c, "observations.db",null,1); }
    public void onCreate(SQLiteDatabase db) { db.execSQL(SCHEMA); }
    public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion) { throw new IllegalStateException(); }
    synchronized long begin() {
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL("INSERT INTO sessions VALUES(NULL,?,0,0,0,0,0,0)",new Object[]{System.currentTimeMillis()/900000L*900000L});
        db.execSQL("DELETE FROM sessions WHERE id NOT IN (SELECT id FROM sessions ORDER BY id DESC LIMIT 30)");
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
    synchronized void erase() { getWritableDatabase().delete("sessions",null,null); }
}
