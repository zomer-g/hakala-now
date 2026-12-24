package il.co.zg.lrtnow;

import android.app.job.JobParameters;
import android.app.job.JobService;

public class RefreshJob extends JobService {
    @Override public boolean onStartJob(JobParameters p) {
        new Thread(() -> {
            boolean ok = Api.refresh(this);
            StatusWidget.show(this, ok ? null : "אין חיבור");
            jobFinished(p, false);
        }).start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters p) { return false; }
}
