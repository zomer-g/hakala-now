package il.co.zg.lrtnow;

import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

public class StatusWidget extends AppWidgetProvider {
    static final String REFRESH = "il.co.zg.lrtnow.REFRESH";
    /** After this long without a successful fetch the colours are no longer trustworthy. */
    static final long STALE = 60 * 60_000L;
    static final int JOB = 1;

    @Override public void onReceive(Context c, Intent i) {
        super.onReceive(c, i);
        boolean manual = REFRESH.equals(i.getAction());
        if (!manual && !AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(i.getAction())) return;
        schedule(c);
        show(c, manual ? "מרענן..." : null);
        PendingResult r = goAsync();
        new Thread(() -> {
            try {
                boolean ok = Api.refresh(c);
                show(c, ok ? null : "אין חיבור");
            } finally {
                if (r != null) r.finish();
            }
        }).start();
    }

    @Override public void onDisabled(Context c) { c.getSystemService(JobScheduler.class).cancel(JOB); }

    static void schedule(Context c) {
        JobScheduler s = c.getSystemService(JobScheduler.class);
        if (s.getPendingJob(JOB) != null) return;
        s.schedule(new JobInfo.Builder(JOB, new ComponentName(c, RefreshJob.class))
                .setPeriodic(15 * 60_000L).setPersisted(true)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
    }

    static void show(Context c, String note) {
        AppWidgetManager.getInstance(c).updateAppWidget(new ComponentName(c, StatusWidget.class),
                render(c, Api.store(c).getString("json", null), Api.store(c).getLong("at", 0), System.currentTimeMillis(), note));
    }

    static RemoteViews render(Context c, String json, long at, long now, String note) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        String time = null;
        boolean stale = now - at > STALE;
        try {
            JSONObject j = new JSONObject(json);
            SimpleDateFormat f = new SimpleDateFormat("HH:mm", Locale.ROOT);
            f.setTimeZone(TimeZone.getTimeZone("Asia/Jerusalem"));
            if (!j.isNull("updatedAt")) time = f.format(new Date(j.getLong("updatedAt")));
            JSONArray a = j.getJSONArray("lines");
            for (int i = 0; i < a.length(); i++) {
                JSONObject l = a.getJSONObject(i);
                String id = l.getString("id");
                int row, label, dot;
                switch (id) {
                    case "L1": row = R.id.row_l1; label = R.id.label_l1; dot = R.id.dot_l1; break;
                    case "L3": row = R.id.row_l3; label = R.id.label_l3; dot = R.id.dot_l3; break;
                    case "L4": row = R.id.row_l4; label = R.id.label_l4; dot = R.id.dot_l4; break;
                    default: continue;
                }
                String text = stale ? "לא ידוע" : l.getString("label");
                v.setTextViewText(label, text);
                v.setImageViewResource(dot, dot(stale ? "unknown" : l.getString("state")));
                v.setContentDescription(row, "קו " + id + ": " + text);
                v.setOnClickPendingIntent(row, open(c, 10 + i, BuildConfig.SITE + "/#" + id));
            }
        } catch (Exception e) {
            if (note == null) note = "טוען...";
        }
        String head = note == null ? "" : note + (time == null ? "" : " · ");
        v.setTextViewText(R.id.time, head + (time == null ? "" : "\u21BB " + time));
        v.setOnClickPendingIntent(R.id.time, PendingIntent.getBroadcast(c, 1,
                new Intent(c, StatusWidget.class).setAction(REFRESH), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        v.setOnClickPendingIntent(R.id.foot, open(c, 2, BuildConfig.SITE + "/"));
        return v;
    }

    private static int dot(String state) {
        switch (state) {
            case "ok": return R.drawable.dot_ok;
            case "partial": return R.drawable.dot_partial;
            case "down": return R.drawable.dot_down;
            default: return R.drawable.dot_none;
        }
    }

    private static PendingIntent open(Context c, int code, String url) {
        return PendingIntent.getActivity(c, code, new Intent(Intent.ACTION_VIEW, Uri.parse(url)),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
