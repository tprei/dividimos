package ai.dividimos.app;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Tells the page about an image another app shared. The image stays with that app: this one makes no copy of it. */
@CapacitorPlugin(name = "SharedImage")
public class SharedImagePlugin extends Plugin {
    private Uri image;
    private long sharedAt;

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (!Intent.ACTION_SEND.equals(intent.getAction())) {
            return;
        }
        Uri shared = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        long now = System.currentTimeMillis();
        JSObject event = new JSObject();
        if (belongsToAnotherApp(shared)) {
            keep(shared, now);
            event.put("sharedAt", now);
        } else {
            keep(null, now);
        }
        notifyListeners("imageShared", event, true);
    }

    @PluginMethod
    public synchronized void read(PluginCall call) {
        JSObject answer = new JSObject();
        if (image != null) {
            answer.put("uri", image.toString());
            answer.put("sharedAt", sharedAt);
        }
        call.resolve(answer);
    }

    @PluginMethod
    public void forget(PluginCall call) {
        keep(null, 0);
        call.resolve();
    }

    private synchronized void keep(Uri shared, long at) {
        image = shared;
        sharedAt = at;
    }

    /** Any app can send any address, so one that points to this app's own files is refused. */
    private boolean belongsToAnotherApp(Uri shared) {
        if (shared == null || !ContentResolver.SCHEME_CONTENT.equals(shared.getScheme())) {
            return false;
        }
        String provider = shared.getHost();
        return provider != null && !provider.startsWith(getContext().getPackageName());
    }
}
