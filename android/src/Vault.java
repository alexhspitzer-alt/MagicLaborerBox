package com.magicbox.capture;

import android.security.keystore.*;
import java.security.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.*;
import java.nio.charset.StandardCharsets;

final class Vault {
    private static SecretKey key;
    private static synchronized SecretKey key() throws GeneralSecurityException, java.io.IOException {
        if(key!=null) return key;
        String alias="capture.v2";
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        key=(SecretKey)store.getKey(alias,null);
        if(key==null) {
            KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setKeySize(256).build());
            key=gen.generateKey();
        }
        return key;
    }
    static byte[] seal(String text,long id,long time) {
        try {
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE,key());
            c.updateAAD(ByteBuffer.allocate(16).putLong(id).putLong(time).array());
            byte[] encrypted=c.doFinal(text.getBytes(StandardCharsets.UTF_8));
            if(c.getIV().length!=12) throw new GeneralSecurityException();
            return ByteBuffer.allocate(12+encrypted.length).put(c.getIV()).put(encrypted).array();
        } catch(Exception e) { throw new IllegalStateException(); }
    }
    static String open(byte[] data,long id,long time) {
        try {
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,data,0,12));
            c.updateAAD(ByteBuffer.allocate(16).putLong(id).putLong(time).array());
            return new String(c.doFinal(data,12,data.length-12),StandardCharsets.UTF_8);
        } catch(Exception e) { throw new IllegalStateException(); }
    }
}
