package com.uniline.finamec;

import android.app.NotificationManager;
import android.content.Context;
import android.graphics.Color;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Marco")
public class MarcoPlugin extends Plugin {

    /** La primera pantalla ya se pintó. */
    @PluginMethod
    public void lista(PluginCall call) {
        ((MainActivity) getActivity()).yaAbrio();
        call.resolve();
    }

    /** Color detrás de las barras del teléfono, y si sus letras van claras. */
    @PluginMethod
    public void tema(PluginCall call) {
        int color = Color.parseColor(call.getString("color", "#F6F7F9")), abajo = Color.parseColor(call.getString("abajo", call.getString("color", "#F6F7F9")));
        boolean oscuro = Boolean.TRUE.equals(call.getBoolean("oscuro", false));
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).tema(color, abajo, oscuro);
            call.resolve();
        });
    }

    /** Android pone el punto en el ícono por su cuenta: con todo leído se quitan los avisos que quedan arriba. */
    @PluginMethod
    public void insignia(PluginCall call) {
        if (call.getInt("numero", 0) == 0) ((NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE)).cancelAll();
        call.resolve();
    }
}
