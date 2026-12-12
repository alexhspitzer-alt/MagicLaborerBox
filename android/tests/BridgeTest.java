package com.magicbox.capture;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
public class BridgeTest {
    static String send(String method,String origin,String code) throws Exception {
        try(Socket s=new Socket("127.0.0.1",Bridge.PORT)) {
            s.setSoTimeout(2000);
            s.getOutputStream().write((method+" /v1/sessions HTTP/1.1\r\nHost: 127.0.0.1:"+Bridge.PORT+
                "\r\nOrigin: "+origin+"\r\nAuthorization: Bearer "+code+"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            return new String(s.getInputStream().readAllBytes(),StandardCharsets.UTF_8);
        }
    }
    public static void main(String[] args) throws Exception {
        Bridge b=new Bridge(()->"[{\"bucket\":1800000000000,\"seconds\":94,\"phrases\":7,\"commitments\":1,\"reminders\":2,\"ideas\":1,\"battery\":1,\"segments\":[{\"at\":12,\"text\":\"TEST — café <b>plain</b>\"}]}]");
        b.start();
        if(args.length>0) { System.out.println(b.pin()); return; }
        assert send("OPTIONS",Bridge.ORIGIN,"").contains("204 No Content");
        assert send("GET","https://example.org",b.pin()).isEmpty();
        assert send("POST",Bridge.ORIGIN,b.pin()).isEmpty();
        assert send("GET",Bridge.ORIGIN,"invalid").contains("403 Forbidden");
        assert send("GET",Bridge.ORIGIN,b.pin()).contains("\"phrases\":7");
        Thread.sleep(150);
        assert Bridge.current==null;
        try { send("GET",Bridge.ORIGIN,b.pin()); throw new AssertionError("replay"); } catch(IOException expected) {}
        Bridge c=new Bridge(()->"[]");
        c.start();
        for(int i=0;i<5;i++) assert send("GET",Bridge.ORIGIN,"invalid").contains("403 Forbidden");
        Thread.sleep(150);
        assert Bridge.current==null;
        System.out.println("Bridge contract passed");
    }
}
