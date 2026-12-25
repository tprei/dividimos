package ai.dividimos.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.SoundPool;
import android.util.SparseIntArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Sounds")
public class SoundsPlugin extends Plugin {
    private final SparseIntArray loaded = new SparseIntArray();
    private SoundPool pool;
    private boolean resumed = true;

    @PluginMethod
    public void play(PluginCall call) {
        int resource = resourceFor(call.getString("name", ""));
        if (resource == 0) {
            call.reject("Unknown sound");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (resumed && ringerIsOn()) {
                playNow(resource);
            }
            call.resolve();
        });
    }

    private static int resourceFor(String name) {
        switch (name) {
            case "brinde":
                return R.raw.brinde;
            case "cofrinho":
                return R.raw.cofrinho;
            case "moeda":
                return R.raw.moeda;
            case "nota":
                return R.raw.nota;
            default:
                return 0;
        }
    }

    private boolean ringerIsOn() {
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        return audio.getRingerMode() == AudioManager.RINGER_MODE_NORMAL;
    }

    private void playNow(int resource) {
        if (pool == null) {
            pool = newPool();
        }
        int ready = loaded.get(resource);
        if (ready == 0) {
            loaded.put(resource, pool.load(getContext(), resource, 1));
        } else {
            pool.play(ready, 1f, 1f, 1, 0, 1f);
        }
    }

    private static SoundPool newPool() {
        SoundPool created = new SoundPool.Builder()
                .setMaxStreams(2)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build())
                .build();
        created.setOnLoadCompleteListener((source, sound, status) -> {
            if (status == 0) {
                source.play(sound, 1f, 1f, 1, 0, 1f);
            }
        });
        return created;
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        resumed = true;
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        resumed = false;
        if (pool == null) {
            return;
        }
        pool.release();
        pool = null;
        loaded.clear();
    }
}
