package com.magicbox.capture;

import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;

public final class Session extends Service {
    static final String STOP = "capture.stop", CHANNEL = "active";
    static volatile String status = "Ready for a session";
    static volatile boolean running;
    static volatile int seconds, phrases;
    private volatile boolean cancelled;
    private boolean keep;
    private static final long LIMIT = 30*60*1000L;
    private static final int ID = 31;
    private final Handler main = new Handler(Looper.getMainLooper());

    public IBinder onBind(Intent i) { return null; }
    public static void channel(Context c) {
        c.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"Listening sessions",NotificationManager.IMPORTANCE_LOW));
    }
    static boolean visible(Context c) {
        NotificationManager m = c.getSystemService(NotificationManager.class);
        return m.areNotificationsEnabled() && m.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    private Notification notice(String msg) {
        PendingIntent stop = PendingIntent.getService(this,0,new Intent(this,Session.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = PendingIntent.getActivity(this,1,new Intent(this,Home.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.wave)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentTitle("Magic Capture  •  "+msg).setContentText("Bluetooth only · Stops after 30 minutes")
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null,"Stop",stop).build()).build();
    }
    public int onStartCommand(Intent i,int flags,int startId) {
        if (i==null || STOP.equals(i.getAction())) {
            cancelled=true;
            if(!running) stopSelf();
            return START_NOT_STICKY;
        }
        if (running) return START_NOT_STICKY;
        if (!visible(this)) { status="Enable session notifications first"; stopSelf(); return START_NOT_STICKY; }
        try { startForeground(ID,notice("Connecting")); }
        catch(RuntimeException e) { status="Could not start. Check permissions."; stopSelf(); return START_NOT_STICKY; }
        keep=i.getBooleanExtra("text",false);
        running=true;
        seconds=phrases=0;
        status="Connecting to earbuds…";
        new Thread(this::runSession,"AudioSession").start();
        return START_NOT_STICKY;
    }
    public void onDestroy() { cancelled=true; super.onDestroy(); }
    private boolean bt(AudioDeviceInfo d) {
        return d!=null && (d.getType()==AudioDeviceInfo.TYPE_BLUETOOTH_SCO || d.getType()==AudioDeviceInfo.TYPE_BLE_HEADSET);
    }
    private boolean routed(AudioRecord rec, AudioManager mgr, AudioDeviceInfo chosen) {
        AudioDeviceInfo actual = mgr.getCommunicationDevice();
        AudioDeviceInfo source = rec.getRoutedDevice();
        return actual!=null && actual.getId()==chosen.getId() && bt(source) && source.getType()==chosen.getType();
    }
    private int battery() { return getSystemService(BatteryManager.class).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY); }
    private void runSession() {
        AudioManager mgr = getSystemService(AudioManager.class);
        PowerManager.WakeLock lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"MagicCapture:session");
        boolean mode=false, selected=false;
        AudioRecord rec=null;
        String end="Session stopped";
        Ledger db=Ledger.get(this);
        long row=-1;
        int commitments=0,reminders=0,ideas=0,base=battery();
        float[] frame=new float[1600];
        try {
            lock.acquire(LIMIT+60000);
            if(mgr.getMode()!=AudioManager.MODE_NORMAL) { end="Audio is busy. End any call first."; return; }
            AudioDeviceInfo chosen=null;
            for(AudioDeviceInfo d:mgr.getAvailableCommunicationDevices()) if(bt(d)) { chosen=d; break; }
            if(chosen==null) { end="Connect earbuds with call audio enabled."; return; }
            try(Ear ear=new Ear(getAssets(),"")) {
                if(cancelled) return;
                mgr.setMode(AudioManager.MODE_IN_COMMUNICATION);
                mode=true;
                selected=mgr.setCommunicationDevice(chosen);
                if(!selected) { end="Could not select the headset."; return; }
                long until=SystemClock.elapsedRealtime()+12000;
                while(!cancelled) {
                    AudioDeviceInfo device=mgr.getCommunicationDevice();
                    if(device!=null && device.getId()==chosen.getId()) break;
                    if(SystemClock.elapsedRealtime()>until) { end="Bluetooth connection timed out."; return; }
                    SystemClock.sleep(100);
                }
                if(cancelled) return;
                AudioFormat fmt=new AudioFormat.Builder().setSampleRate(16000).setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_FLOAT).build();
                rec=new AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
                    .setAudioFormat(fmt).setBufferSizeInBytes(Math.max(64000,AudioRecord.getMinBufferSize(16000,
                    AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_FLOAT)*2)).build();
                for(AudioDeviceInfo d:mgr.getDevices(AudioManager.GET_DEVICES_INPUTS))
                    if(d.getType()==chosen.getType() && d.getAddress().equals(chosen.getAddress())) { rec.setPreferredDevice(d); break; }
                rec.startRecording();
                if(rec.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING) { end="Microphone unavailable"; return; }
                // Discard all warm-up input. Require the actual source to be Bluetooth.
                for(int n=0; n<30 && !cancelled && !routed(rec,mgr,chosen); n++) {
                    rec.read(frame,0,frame.length,AudioRecord.READ_NON_BLOCKING);
                    Arrays.fill(frame,0);
                    SystemClock.sleep(100);
                }
                if(cancelled) return;
                if(!routed(rec,mgr,chosen)) { end="No Bluetooth input verified. Stopped."; return; }
                int sourceId=rec.getRoutedDevice().getId();
                // Flush warm-up samples collected before the selected route settled.
                long flushUntil=SystemClock.elapsedRealtime()+500;
                while(!cancelled && SystemClock.elapsedRealtime()<flushUntil) {
                    if(!routed(rec,mgr,chosen) || rec.getRoutedDevice().getId()!=sourceId) {
                        end="Bluetooth input changed. Stopped."; return;
                    }
                    int n=rec.read(frame,0,frame.length,AudioRecord.READ_NON_BLOCKING);
                    Arrays.fill(frame,0);
                    if(n<0) { end="Microphone interrupted"; return; }
                    if(n==0) SystemClock.sleep(10);
                }
                if(cancelled) return;
                AtomicBoolean lost=new AtomicBoolean();
                rec.addOnRoutingChangedListener(r -> {
                    AudioDeviceInfo d=r.getRoutedDevice();
                    if(!bt(d) || d.getId()!=sourceId) lost.set(true);
                },main);
                status=keep?"Listening · Saving text locally":"Listening · Diagnostics only";
                getSystemService(NotificationManager.class).notify(ID,notice(keep?"Saving text":"Diagnostics only"));
                long start=SystemClock.elapsedRealtime(), last=start;
                row=db.begin();
                int offset=0, saved=0;
                while(!cancelled) {
                    long now=SystemClock.elapsedRealtime();
                    if(now-start>=LIMIT) { end="30-minute limit reached"; break; }
                    if(lost.get() || !routed(rec,mgr,chosen) || mgr.getMode()!=AudioManager.MODE_IN_COMMUNICATION) {
                        end="Audio route changed. Session stopped."; break;
                    }
                    if(now-last>4000) { end="No audio received. Session stopped."; break; }
                    int n=rec.read(frame,offset,frame.length-offset,AudioRecord.READ_NON_BLOCKING);
                    if(n<0) { end="Microphone interrupted"; break; }
                    if(n==0) { SystemClock.sleep(20); continue; }
                    last=now;
                    offset+=n;
                    if(offset<frame.length) continue;
                    offset=0;
                    AudioDeviceInfo d=rec.getRoutedDevice();
                    if(cancelled || lost.get() || !bt(d) || d.getId()!=sourceId || !routed(rec,mgr,chosen)) {
                        if(!cancelled) end="Bluetooth disconnected. Stopped.";
                        break;
                    }
                    String text=ear.push(frame);
                    Arrays.fill(frame,0);
                    seconds=(int)((now-start)/1000);
                    if(!text.isEmpty()) {
                        phrases++;
                        if(keep) db.add(row,seconds,text);
                    }
                    if(!text.isEmpty() || seconds-saved>=5) {
                        if(!visible(this)) { end="Notifications unavailable. Stopped."; break; }
                        AudioRecordingConfiguration info=rec.getActiveRecordingConfiguration();
                        if(mgr.isMicrophoneMute() || (info!=null && info.isClientSilenced())) {
                            end="Microphone muted or in use. Stopped."; break;
                        }
                        db.save(row,seconds,phrases,commitments,reminders,ideas,base-battery());
                        saved=seconds;
                    }
                }
                if((cancelled || end.startsWith("30-minute")) && !lost.get() && routed(rec,mgr,chosen)) {
                    rec.stop();
                    String tail=ear.finish();
                    if(!tail.isEmpty()) {
                        phrases++;
                        if(keep) db.add(row,seconds,tail);
                    }
                }
            }
        } catch(RuntimeException | LinkageError failure) {
            end="Capture unavailable. Check call audio and permissions.";
        } finally {
            Arrays.fill(frame,0);
            if(rec!=null) { try { rec.stop(); } catch(RuntimeException ignored) {} rec.release(); }
            try { if(selected) mgr.clearCommunicationDevice(); } catch(RuntimeException ignored) {}
            try { if(mode) mgr.setMode(AudioManager.MODE_NORMAL); } catch(RuntimeException ignored) {}
            if(lock.isHeld()) lock.release();
            try {
                if(row>=0) db.save(row,seconds,phrases,commitments,reminders,ideas,base-battery());
            } catch(RuntimeException e) { end="Could not save counts"; }
            status=end;
            main.post(()->{ stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); running=false; });
        }
    }
}
