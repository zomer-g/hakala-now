package il.co.zg.lrtnow;

import static org.junit.Assert.assertEquals;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.FileOutputStream;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "iw-w400dp-h800dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class WidgetTest {
    static final String JSON = "{\"updatedAt\":1798133640000,\"lines\":[{\"id\":\"L1\",\"state\":\"ok\",\"label\":\"סדיר\"},{\"id\":\"L3\",\"state\":\"partial\",\"label\":\"שירות חלקי\"},{\"id\":\"L4\",\"state\":\"down\",\"label\":\"מושבת\"}]}";
    final Context c = RuntimeEnvironment.getApplication();

    View view(String json, long age) {
        long now = 1798133700000L;
        FrameLayout parent = new FrameLayout(c);
        View v = StatusWidget.render(c, json, now - age, now, null).apply(c, parent);
        float d = c.getResources().getDisplayMetrics().density;
        int w = (int) (165 * d), h = (int) (175 * d);
        v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, w, h);
        return v;
    }

    static String text(View v, int id) { return ((TextView) v.findViewById(id)).getText().toString(); }

    @Test public void showsStates() throws Exception {
        View v = view(JSON, 60_000);
        assertEquals("סדיר", text(v, R.id.label_l1));
        assertEquals("שירות חלקי", text(v, R.id.label_l3));
        assertEquals("מושבת", text(v, R.id.label_l4));
        assertEquals("\u21BB 19:34", text(v, R.id.time));
        Bitmap b = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888);
        v.draw(new Canvas(b));
        try (FileOutputStream o = new FileOutputStream(System.getProperty("out"))) { b.compress(Bitmap.CompressFormat.PNG, 100, o); }
    }

    @Test public void oldDataTurnsGrey() { assertEquals("לא ידוע", text(view(JSON, 2 * 3600_000L), R.id.label_l1)); }

    @Test public void noDataYet() { assertEquals("טוען...", text(view(null, 0), R.id.time)); }
}
