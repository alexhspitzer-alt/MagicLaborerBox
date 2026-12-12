package com.magicbox.capture;

import android.content.res.AssetManager;
import com.k2fsa.sherpa.onnx.*;

// Streaming loop adapted from k2-fsa/sherpa-onnx android/SherpaOnnx (Apache-2.0).
final class Ear implements AutoCloseable {
    private final OnlineRecognizer engine;
    private final OnlineStream stream;
    private int samples;
    Ear(AssetManager assets, String path) {
        OnlineRecognizerConfig config = new OnlineRecognizerConfig();
        config.getFeatConfig().setSampleRate(16000);
        config.getFeatConfig().setFeatureDim(80);
        OnlineModelConfig model = config.getModelConfig();
        model.setNumThreads(2);
        model.setDebug(false);
        model.setTokens(path + "tokens.txt");
        String suffix = "-epoch-99-avg-1.int8.onnx";
        model.getTransducer().setEncoder(path + "encoder" + suffix);
        model.getTransducer().setDecoder(path + "decoder" + suffix);
        model.getTransducer().setJoiner(path + "joiner" + suffix);
        config.setEnableEndpoint(true);
        engine = new OnlineRecognizer(assets, config);
        stream = engine.createStream("");
        if (stream.getPtr() == 0) throw new IllegalStateException();
    }
    String push(float[] pcm) {
        stream.acceptWaveform(pcm, 16000);
        samples += pcm.length;
        while (engine.isReady(stream)) engine.decode(stream);
        if (samples < 16000 * 20 && !engine.isEndpoint(stream)) return "";
        String text = engine.getResult(stream).getText().trim();
        engine.reset(stream);
        samples = 0;
        return text;
    }
    String finish() {
        if(samples==0) return "";
        stream.acceptWaveform(new float[9600],16000);
        stream.inputFinished();
        while(engine.isReady(stream)) engine.decode(stream);
        return engine.getResult(stream).getText().trim();
    }
    public void close() {
        stream.release();
        engine.release();
    }
}
