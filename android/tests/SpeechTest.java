package com.magicbox.capture;

import java.io.File;
import javax.sound.sampled.*;
import java.util.Arrays;

public class SpeechTest {
    public static void main(String[] args) throws Exception {
        assert Signals.classify("") == 0;
        assert Signals.classify("I’LL call you") == 9;
        assert Signals.classify("I will follow up at 555-1234") == 11;
        assert Signals.classify("What if we could?") == 12;
        assert Signals.classify("Alex's email address") == 8;
        try (Ear ear = new Ear(null, args[0]+"/")) {
            for (int k=1; k<args.length; k++) {
                int detected = 0;
                try (AudioInputStream in = AudioSystem.getAudioInputStream(new File(args[k]))) {
                    assert in.getFormat().getSampleRate()==16000;
                    byte[] b = in.readAllBytes();
                    float[] f = new float[1600];
                    for (int i=0;i<b.length+96000;i+=3200) {
                        Arrays.fill(f,0);
                        for (int j=0;j<1600 && i+2*j+1<b.length;j++)
                            f[j] = ((b[i+2*j]&255) + (b[i+2*j+1]<<8)) / 32768f;
                        detected |= ear.push(f);
                    }
                }
                System.out.println("Fixture "+k+" • detected flags "+detected);
                assert (detected & Signals.PHRASE)!=0;
                if (k>=2) assert (detected & Signals.REMINDER)!=0;
            }
        }
    }
}
