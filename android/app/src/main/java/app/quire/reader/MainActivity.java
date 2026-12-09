package app.quire.reader;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(VolumeKeysPlugin.class);
        normalizeShareIntent(getIntent());
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        normalizeShareIntent(intent);
        super.onNewIntent(intent);
    }

    /**
     * "Share to Quire" arrives as ACTION_SEND with the file in EXTRA_STREAM.
     * Turn it into ACTION_VIEW with the file as data, so the app's open-file
     * handling (Capacitor's appUrlOpen) sees it the same way as "Open with".
     */
    private void normalizeShareIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (stream == null) return;
        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(stream);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (VolumeKeysPlugin.enabled && (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0 && getBridge() != null) {
                String dir = code == KeyEvent.KEYCODE_VOLUME_UP ? "up" : "down";
                getBridge().triggerWindowJSEvent("quireVolumeKey", "{ \"dir\": \"" + dir + "\" }");
            }
            return true; // the page turns; the volume stays where it is
        }
        return super.dispatchKeyEvent(event);
    }
}
