package pl.matixpompayt.mewa;

import android.annotation.TargetApi;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.Executor;

/** Odcisk palca / twarz zamiast PIN-u (systemowe okno, Android 10+). Aplikacja dostaje tylko odpowiedź tak/nie. */
@CapacitorPlugin(name = "MewaBio")
public class BioPlugin extends Plugin {

    @PluginMethod
    public void check(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ok", Build.VERSION.SDK_INT >= 29 && ready());
        call.resolve(r);
    }

    @TargetApi(29)
    @SuppressWarnings("deprecation")
    private boolean ready() {
        BiometricManager m = getContext().getSystemService(BiometricManager.class);
        return m != null && m.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @PluginMethod
    public void ask(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29) {
            call.reject("brak");
            return;
        }
        getActivity().runOnUiThread(() -> prompt(call));
    }

    @TargetApi(29)
    private void prompt(PluginCall call) {
        Executor ex = getContext().getMainExecutor();
        new BiometricPrompt.Builder(getActivity())
            .setTitle(call.getString("title", "Mewa"))
            .setNegativeButton("Użyj PIN-u", ex, (d, w) -> call.reject("pin"))
            .build()
            .authenticate(new CancellationSignal(), ex, new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    call.resolve();
                }

                @Override
                public void onAuthenticationError(int code, CharSequence msg) {
                    call.reject(String.valueOf(msg));
                }
            });
    }
}
