package com.magicbox.capture;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import java.util.function.Supplier;

/** One read, same device, fixed route, fixed origin, short-lived proof. */
final class Bridge implements AutoCloseable {
    static final String ORIGIN = "https://alexhspitzer-alt.github.io";
    static final int PORT = 38641;
    static volatile Bridge current;
    private final ServerSocket server;
    private final String code=String.format(Locale.ROOT,"%08d",new SecureRandom().nextInt(100000000));
    private final long expires=System.nanoTime()+120000000000L;
    private int failures;
    private final Supplier<String> rows;
    private volatile Socket peer;
    Bridge(Supplier<String> rows) throws IOException {
        this.rows=rows;
        server=new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress("127.0.0.1",PORT),3);
        server.setSoTimeout(500);
    }
    long remaining() { return Math.max(0,(expires-System.nanoTime())/1000000000L); }
    String pin() { return code; }
    void start() {
        current=this;
        new Thread(()->{
            try {
                while(!server.isClosed() && remaining()>0 && failures<5) {
                    try(Socket client=server.accept()) {
                        peer=client;
                        client.setSoTimeout(1500);
                        if(serve(client)) break;
                    } catch(IOException ignored) {}
                }
            } finally { close(); if(current==this) current=null; }
        },"ReadCounts").start();
    }
    public void close() {
        try { server.close(); } catch(IOException ignored) {}
        try { if(peer!=null) peer.close(); } catch(IOException ignored) {}
    }
    private boolean serve(Socket client) throws IOException {
        InputStream in=new BufferedInputStream(client.getInputStream());
        StringBuilder buffer=new StringBuilder();
        long deadline=System.nanoTime()+2000000000L;
        while(buffer.length()<8192 && System.nanoTime()<deadline && remaining()>0) {
            int ch=in.read();
            if(ch<0 || ch>127) return false;
            buffer.append((char)ch);
            int n=buffer.length();
            if(ch!=10 || n<4 || !buffer.substring(n-4).equals("\r\n\r\n")) continue;
            String[] lines=buffer.toString().split("\r\n");
            Map<String,String> headers=new HashMap<>();
            for(int k=1;k<lines.length;k++) {
                int i=lines[k].indexOf(':');
                if(i<=0 || headers.put(lines[k].substring(0,i).toLowerCase(Locale.ROOT),lines[k].substring(i+1).trim())!=null)
                    return false;
            }
            if(!ORIGIN.equals(headers.get("origin")) || !("127.0.0.1:"+PORT).equals(headers.get("host"))) return false;
            if(lines[0].equals("OPTIONS /v1/sessions HTTP/1.1")) {
                reply(client,"204 No Content",""); return false;
            }
            if(!lines[0].equals("GET /v1/sessions HTTP/1.1")) return false;
            if(!MessageDigest.isEqual(("Bearer "+code).getBytes(StandardCharsets.US_ASCII),
                    headers.getOrDefault("authorization","").getBytes(StandardCharsets.US_ASCII))) {
                failures++; reply(client,"403 Forbidden","{}"); return false;
            }
            if(remaining()==0 || server.isClosed()) return false;
            String body=rows.get();
            try { reply(client,"200 OK",body); } catch(IOException ignored) {}
            return true;
        }
        return false;
    }
    private void reply(Socket s,String status,String body) throws IOException {
        String head="HTTP/1.1 "+status+"\r\nConnection: close\r\nCache-Control: no-store\r\n"+
            "Access-Control-Allow-Origin: "+ORIGIN+"\r\nAccess-Control-Allow-Methods: GET\r\n"+
            "Access-Control-Allow-Headers: Authorization\r\nAccess-Control-Allow-Private-Network: true\r\n"+
            "Content-Type: application/json\r\nContent-Length: "+body.getBytes(StandardCharsets.UTF_8).length+"\r\n\r\n";
        s.getOutputStream().write((head+body).getBytes(StandardCharsets.UTF_8));
    }
}
