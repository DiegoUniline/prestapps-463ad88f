package com.uniline.finamec;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/** La página va entre la barra de arriba y la de abajo, que toman su color; la marca tapa el arranque y la vista de apps recientes. */
public class MainActivity extends BridgeActivity {

    private static final int LETRA_MAXIMA = 130;
    private volatile boolean lista = false;
    private boolean oscuro = false;

    @Override
    protected void onCreate(Bundle estado) {
        SplashScreen.installSplashScreen(this).setKeepOnScreenCondition(() -> !lista);
        // Si la página no avisa, no se queda tapada.
        new Handler(Looper.getMainLooper()).postDelayed(this::yaAbrio, 10000);
        registerPlugin(BovedaPlugin.class);
        registerPlugin(MarcoPlugin.class);
        EdgeToEdge.enable(this);
        super.onCreate(estado);
        // En la vista de apps recientes se verían nombres y saldos.
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);

        View marco = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(marco, (v, todo) -> {
            Insets barras = todo.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets teclado = todo.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(barras.left, barras.top, barras.right, Math.max(barras.bottom, teclado.bottom));
            // En ceros y no «consumido»: así la página recalcula sus márgenes al cerrar el teclado.
            return new WindowInsetsCompat.Builder(todo)
                .setInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(), Insets.NONE)
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build();
        });
        if (bridge == null) { // el teléfono no tiene con qué mostrar la página
            yaAbrio();
            return;
        }
        WebView web = bridge.getWebView();
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.getSettings().setTextZoom(Math.min(web.getSettings().getTextZoom(), LETRA_MAXIMA));
    }

    @Override
    public void onResume() {
        super.onResume();
        if (Build.VERSION.SDK_INT < 33) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        barras();
    }

    @Override
    public void onPause() {
        if (Build.VERSION.SDK_INT < 33) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        super.onPause();
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration nueva) {
        super.onConfigurationChanged(nueva);
        getWindow().getDecorView().post(this::barras);
    }

    void yaAbrio() {
        lista = true;
    }

    void tema(int arriba, int abajo, boolean letrasClaras) {
        oscuro = letrasClaras;
        findViewById(android.R.id.content).setBackground(new DosColores(arriba, abajo));
        barras();
    }

    /** La página tapa el centro: solo se ven detrás de las dos barras. */
    private static class DosColores extends Drawable {
        private final Paint pincel = new Paint();
        private final int arriba, abajo;

        DosColores(int arriba, int abajo) {
            this.arriba = arriba;
            this.abajo = abajo;
        }

        @Override
        public void draw(@NonNull Canvas c) {
            pincel.setColor(arriba);
            c.drawRect(getBounds(), pincel);
            pincel.setColor(abajo);
            c.drawRect(getBounds().left, getBounds().exactCenterY(), getBounds().right, getBounds().bottom, pincel);
        }

        @Override
        public void setAlpha(int alfa) {}

        @Override
        public void setColorFilter(ColorFilter filtro) {}

        @Override
        public int getOpacity() {
            return PixelFormat.OPAQUE;
        }
    }

    private void barras() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setAppearanceLightStatusBars(!oscuro);
        c.setAppearanceLightNavigationBars(!oscuro);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        else getWindow().setNavigationBarColor(Build.VERSION.SDK_INT >= 26 || oscuro ? Color.TRANSPARENT : 0x66000000);
    }
}
