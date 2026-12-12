package com.magicbox.capture;

import java.util.Locale;
import java.util.regex.Pattern;

/** This is the only output of recognition. No variable-length fields cross this boundary. */
final class Signals {
    static final int COMMITMENT = 1, REMINDER = 2, IDEA = 4, PHRASE = 8;
    private static final Pattern commit = Pattern.compile("\\b(i will|i'll|i am going to|i'm going to|i promised)\\b");
    private static final Pattern remind = Pattern.compile("\\b(remind me|i need to|i have to|don't forget|follow up|remember to)\\b");
    private static final Pattern idea = Pattern.compile("\\b(what if|we could|i could|i wonder|i have an idea|how about)\\b");

    static int classify(String raw) {
        if (raw == null || raw.trim().isEmpty()) return 0;
        String text = raw.toLowerCase(Locale.ROOT).replace('’','\'').replaceAll("[^a-z']+", " ");
        return PHRASE | (commit.matcher(text).find() ? COMMITMENT : 0)
            | (remind.matcher(text).find() ? REMINDER : 0) | (idea.matcher(text).find() ? IDEA : 0);
    }
}
