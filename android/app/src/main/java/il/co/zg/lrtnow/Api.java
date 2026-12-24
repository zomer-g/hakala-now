package il.co.zg.lrtnow;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/** Fetches the line status and keeps the last good answer. */
final class Api {
    static SharedPreferences store(Context c) { return c.getSharedPreferences("status", Context.MODE_PRIVATE); }

    static boolean refresh(Context c) {
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(BuildConfig.SITE + "/api/status").openConnection();
            h.setConnectTimeout(4000);
            h.setReadTimeout(4000);
            h.setUseCaches(false);
            if (h.getResponseCode() != 200) return false;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = h.getInputStream()) {
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            }
            String s = out.toString("UTF-8");
            new JSONObject(s).getJSONArray("lines");
            store(c).edit().putString("json", s).putLong("at", System.currentTimeMillis()).commit();
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (h != null) h.disconnect();
        }
    }
}
