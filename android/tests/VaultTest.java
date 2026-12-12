package com.magicbox.capture;
import javax.crypto.KeyGenerator;
import java.util.Arrays;
public class VaultTest {
    public static void main(String[] args) throws Exception {
        // Substitute a temporary test key for AndroidKeyStore on the host JVM.
        var key=Vault.class.getDeclaredField("key");
        key.setAccessible(true);
        key.set(null,KeyGenerator.getInstance("AES").generateKey());
        String t="Testing — café";
        byte[] sealed=Vault.seal(t,1,2);
        assert t.equals(Vault.open(sealed,1,2));
        assert !Arrays.equals(sealed,Vault.seal(t,1,2));
        try { Vault.open(sealed,2,2); throw new AssertionError(); } catch(IllegalStateException expected) {}
        sealed[14]^=1;
        try { Vault.open(sealed,1,2); throw new AssertionError(); } catch(IllegalStateException expected) {}
        System.out.println("Vault tests passed with an ephemeral JVM key");
    }
}
