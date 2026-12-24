package il.co.zg.lrtnow;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;

public class MainActivity extends Activity {
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.main);
        AppWidgetManager m = getSystemService(AppWidgetManager.class);
        View add = findViewById(R.id.add);
        if (!m.isRequestPinAppWidgetSupported()) {
            add.setVisibility(View.GONE);
            ((TextView) findViewById(R.id.how)).setText("לחיצה ארוכה על מסך הבית, ואז ווידג'טים, ואז הקלה עכשיו.");
        }
        add.setOnClickListener(v -> m.requestPinAppWidget(new ComponentName(this, StatusWidget.class), null, null));
        findViewById(R.id.site).setOnClickListener(v -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SITE))));
    }
}
