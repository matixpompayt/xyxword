package pl.matixpompayt.nocnawisnia;

import android.content.Context;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.TimeUnit;

/** Włącza i wyłącza sprawdzanie puli Jackpota w tle (co ok. 15 minut, tylko z internetem). */
@CapacitorPlugin(name = "JackpotWatch")
public class JackpotWatchPlugin extends Plugin {
    @PluginMethod
    public void set(PluginCall call) {
        Context c = getContext();
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        c.getSharedPreferences(JackpotWorker.PREFS, Context.MODE_PRIVATE).edit()
            .putString("uid", call.getString("uid", ""))
            .putString("project", call.getString("project", ""))
            .putString("key", call.getString("key", ""))
            .remove("w").apply();
        WorkManager wm = WorkManager.getInstance(c);
        if (on) {
            wm.enqueueUniquePeriodicWork("jackpot", ExistingPeriodicWorkPolicy.UPDATE,
                new PeriodicWorkRequest.Builder(JackpotWorker.class, 15, TimeUnit.MINUTES)
                    .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build());
        } else {
            wm.cancelUniqueWork("jackpot");
        }
        call.resolve();
    }
}
