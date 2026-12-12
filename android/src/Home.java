package com.magicbox.capture;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

public final class Home extends Activity {
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final String[] permissions={Manifest.permission.RECORD_AUDIO,Manifest.permission.BLUETOOTH_CONNECT,Manifest.permission.POST_NOTIFICATIONS};
    private LinearLayout body;
    private TextView state, clock, history, pairing;
    private Button start, share, open, erase;
    private CheckBox consent;
    private Ledger ledger;
    private boolean busy;
    private int dp(int n){ return Math.round(getResources().getDisplayMetrics().density*n); }
    private TextView label(String text,int size,String color,int margin) {
        TextView v=new TextView(this);
        v.setText(text); v.setTextSize(size); v.setTextColor(Color.parseColor(color));
        v.setPadding(0,dp(margin),0,dp(4)); v.setLineSpacing(0,1.1f);
        body.addView(v);
        return v;
    }
    private Button button(String text, Runnable click,boolean primary) {
        Button v=new Button(this);
        v.setText(text); v.setAllCaps(false); v.setTextSize(16); v.setMinHeight(dp(54));
        GradientDrawable bg=new GradientDrawable();
        bg.setCornerRadius(dp(14)); bg.setColor(Color.parseColor(primary?"#A3E6C7":"#22332F"));
        v.setBackground(bg);
        v.setTextColor(Color.parseColor(primary?"#10201C":"#D4F1E4"));
        v.setOnClickListener(x->click.run());
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2); p.topMargin=dp(10);
        body.addView(v,p);
        return v;
    }
    public void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        Session.channel(this);
        ledger=Ledger.get(this);
        ScrollView sc=new ScrollView(this);
        body=new LinearLayout(this); body.setOrientation(LinearLayout.VERTICAL);
        sc.addView(body);
        sc.setOnApplyWindowInsetsListener((v,w)->{
            Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            v.setPadding(dp(24)+i.left,i.top+dp(16),dp(24)+i.right,i.bottom+dp(30)); return w;
        });
        setContentView(sc);
        String mint="#A3E6C7",soft="#B5C9C1",white="#F2FBF5";
        label("MAGIC LABORER BOX    /    01",12,mint,12).setLetterSpacing(.13f);
        label("Magic Capture",34,white,7).setTypeface(Typeface.DEFAULT_BOLD);
        label("English  ·  Bluetooth mic  ·  30 min max",15,soft,0);
        state=label("",18,mint,24);
        clock=label("",28,white,2); clock.setTypeface(Typeface.MONOSPACE);
        consent=new CheckBox(this);
        consent.setText("I’m alone or everyone has agreed to this session.");
        consent.setTextSize(16); consent.setMinHeight(dp(64));
        body.addView(consent);
        start=button("Start session",this::toggle,true);
        label("Audio and words stay in memory. Only counts, approximate start time, duration and battery change are saved. Pause for three seconds before stopping.",14,soft,10);
        label("Session history",22,white,25);
        label("Last 30 sessions · Cues can overlap and include anyone speaking nearby.",14,soft,2);
        history=label("",15,white,6);
        label("Read in Laborer Box",22,white,24);
        label("Share these counts once with the website on this phone. Enter the code in Phone sessions within two minutes.",14,soft,3);
        pairing=label("",21,mint,3); pairing.setTypeface(Typeface.MONOSPACE);
        share=button("Get one-time code",this::pair,false);
        open=button("Open Laborer Box",()->{
            try { startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(Bridge.ORIGIN+"/MagicLaborerBox/#phone-sessions"))); }
            catch(ActivityNotFoundException e) { toast("Open Magic Laborer Box in a browser on this phone."); }
        },false);
        erase=button("Clear history",()->new AlertDialog.Builder(this).setTitle("Clear all saved counts?")
            .setMessage("This removes the session rows from this phone.").setNegativeButton("Cancel",null)
            .setPositiveButton("Clear",(d,i)->{if(!Session.running && Bridge.current==null){ledger.erase();refresh();}}).show(),false);
        label("On-device recognition by sherpa-onnx · Zipformer 20M\nLicenses included in the app assets · v0.1",12,soft,18);
        refresh();
    }
    private void toggle() {
        if(Session.running) {
            startService(new Intent(this,Session.class).setAction(Session.STOP)); return;
        }
        if(!consent.isChecked()) { toast("Please confirm consent for this session."); return; }
        for(String p:permissions) if(checkSelfPermission(p)!=PackageManager.PERMISSION_GRANTED) {
            requestPermissions(permissions,44); return;
        }
        if(!Session.visible(this)) { toast("Enable session notifications in Settings."); return; }
        consent.setChecked(false);
        startForegroundService(new Intent(this,Session.class));
        start.setEnabled(false);
    }
    public void onRequestPermissionsResult(int code,String[] perms,int[] grants) {
        super.onRequestPermissionsResult(code,perms,grants);
        if(code==44) toast("Check permissions, then tap Start session.");
    }
    private void pair() {
        Bridge bridge=Bridge.current;
        if(bridge!=null) { bridge.close(); return; }
        try {
            Ledger db=ledger;
            new Bridge(()->db.recent().toString()).start();
        } catch(Exception e) { toast("Local port busy. Please try again."); }
    }
    private void toast(String msg) { Toast.makeText(this,msg,Toast.LENGTH_LONG).show(); }
    private String elapsed(int t) { return String.format(Locale.ROOT,"%02d:%02d",t/60,t%60); }
    private void refresh() {
        JSONArray all=ledger.recent();
        StringBuilder s=new StringBuilder();
        for(int i=0;i<all.length();i++) {
            JSONObject o=all.optJSONObject(i);
            s.append(android.text.format.DateFormat.format("MMM d · HH:mm",o.optLong("bucket")))
             .append("   /   ").append(elapsed(o.optInt("seconds"))).append("   /   ").append(o.optInt("phrases")).append(" phrases\n")
             .append(o.optInt("commitments")).append(" commitments  ·  ").append(o.optInt("reminders")).append(" reminders  ·  ")
             .append(o.optInt("ideas")).append(" ideas\nBattery change   ").append(-o.optInt("battery")).append(" pp\n\n");
        }
        history.setText(all.length()==0 ? "No saved sessions yet." : s.toString().trim());
        erase.setVisibility(all.length()==0?View.GONE:View.VISIBLE);
    }
    private final Runnable tick=new Runnable() {
        public void run() {
            boolean active=Session.running;
            Bridge bridge=Bridge.current;
            if(busy!=active || active) refresh();
            busy=active;
            start.setText(active?"Stop session":"Start session");
            start.setEnabled(true);
            state.setText(Session.status);
            clock.setText(elapsed(Session.seconds)+"  ·  "+Session.phrases+" phrases");
            consent.setVisibility(active?View.GONE:View.VISIBLE);
            erase.setEnabled(!active && bridge==null);
            share.setText(bridge==null?"Get one-time code":"Cancel access");
            pairing.setText(bridge==null?"":bridge.pin()+"   "+bridge.remaining()+" s");
            open.setVisibility(bridge==null?View.GONE:View.VISIBLE);
            handler.postDelayed(this,750);
        }
    };
    public void onResume() { super.onResume(); refresh(); tick.run(); }
    public void onPause() { handler.removeCallbacks(tick); super.onPause(); }
}
