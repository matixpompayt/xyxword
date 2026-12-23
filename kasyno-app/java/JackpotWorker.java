package pl.matixpompayt.nocnawisnia;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.NumberFormat;
import java.util.Locale;
import org.json.JSONObject;

/** Czyta publiczną pulę Jackpota z Firestore i powiadamia o progach (20, 50, 100 tys. zł) oraz o trafieniu. */
public class JackpotWorker extends Worker {
    static final String PREFS = "jackpot";
    private static final long[] STEPS = {2000000L, 5000000L, 10000000L, 25000000L, 50000000L, 100000000L};

    public JackpotWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    @NonNull
    @Override
    public Result doWork() {
        SharedPreferences sp = getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            JSONObject f = doc(sp, "jackpot/pula");
            long sum = 0;
            for (int i = 0; i < 4; i++) sum += num(f, "p" + i);
            String w = str(f, "w");
            int step = 0;
            for (long s : STEPS) if (sum >= s) step++;
            if (sp.contains("w")) {
                if (!w.isEmpty() && !w.equals(sp.getString("w", ""))) {
                    JSONObject win = doc(sp, "jackpotWin/" + w);
                    if (!str(win, "uid").equals(sp.getString("uid", "")))
                        show(101, "Jackpot trafiony!", str(win, "n") + " zgarnia " + zl(num(win, "amt")) + ". Pula rośnie od nowa.");
                } else if (step > sp.getInt("step", 0)) {
                    show(102, "Jackpot przebił " + zl(STEPS[step - 1]), "W puli jest już " + zl(sum) + ".");
                }
            }
            sp.edit().putString("w", w).putInt("step", step).apply();
            return Result.success();
        } catch (Exception e) {
            return Result.success(); // brak internetu albo reguł: następna próba za 15 minut
        }
    }

    private static JSONObject doc(SharedPreferences sp, String path) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL("https://firestore.googleapis.com/v1/projects/" + sp.getString("project", "")
            + "/databases/(default)/documents/" + path + "?key=" + sp.getString("key", "")).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(15000);
        try (InputStream in = h.getInputStream()) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
            return new JSONObject(o.toString("UTF-8")).getJSONObject("fields");
        } finally {
            h.disconnect();
        }
    }

    private static long num(JSONObject f, String k) {
        JSONObject v = f.optJSONObject(k);
        return v == null ? 0 : Long.parseLong(v.optString("integerValue", "0"));
    }

    private static String str(JSONObject f, String k) {
        JSONObject v = f.optJSONObject(k);
        return v == null ? "" : v.optString("stringValue", "");
    }

    private static String zl(long gr) {
        return NumberFormat.getIntegerInstance(new Locale("pl", "PL")).format(gr / 100) + " zł";
    }

    private void show(int id, String title, String text) {
        Context c = getApplicationContext();
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        if (Build.VERSION.SDK_INT >= 26)
            c.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("jackpot", "Jackpot", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent pi = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationManagerCompat.from(c).notify(id, new NotificationCompat.Builder(c, "jackpot").setSmallIcon(R.drawable.ic_stat_w)
            .setColor(0xFFC4203C).setContentTitle(title).setContentText(text).setAutoCancel(true).setContentIntent(pi).build());
    }
}
