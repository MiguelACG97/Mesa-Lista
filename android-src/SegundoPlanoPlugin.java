package com.miguelacg.mesalista;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SegundoPlano")
public class SegundoPlanoPlugin extends Plugin {

    @Override
    public void load() {
        // que el motor de la web no se congele cuando la app no está a la vista
        try {
            if (Build.VERSION.SDK_INT >= 26) getBridge().getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void iniciar(PluginCall call) {
        Context c = getContext();
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4712);
        }
        Intent i = new Intent(c, SegundoPlanoService.class);
        i.putExtra("titulo", call.getString("titulo", "Preparando tu colección"));
        i.putExtra("texto", call.getString("texto", "Sigo aunque bloquees el móvil."));
        try { ContextCompat.startForegroundService(c, i); call.resolve(); }
        catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void actualizar(PluginCall call) {
        Context c = getContext();
        SegundoPlanoService.canales(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(SegundoPlanoService.ID, SegundoPlanoService.nota(c, call.getString("titulo", "Preparando tu colección"), call.getString("texto", ""), call.getInt("hecho", 0), call.getInt("total", 0)));
        call.resolve();
    }

    @PluginMethod
    public void parar(PluginCall call) {
        getContext().stopService(new Intent(getContext(), SegundoPlanoService.class));
        call.resolve();
    }

    @PluginMethod
    public void avisar(PluginCall call) {
        Context c = getContext();
        SegundoPlanoService.canales(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(4713, new NotificationCompat.Builder(c, SegundoPlanoService.CANAL_FIN)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(call.getString("titulo", "Mesa Lista"))
            .setContentText(call.getString("texto", ""))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(call.getString("texto", "")))
            .setAutoCancel(true)
            .setContentIntent(SegundoPlanoService.abrirApp(c))
            .build());
        call.resolve();
    }

    @PluginMethod
    public void pantalla(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("encendida", true));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    @PluginMethod
    public void estado(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        boolean libre = true;
        if (Build.VERSION.SDK_INT >= 23) {
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            libre = pm.isIgnoringBatteryOptimizations(c.getPackageName());
        }
        r.put("sinLimiteBateria", libre);
        r.put("notificaciones", Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
        call.resolve(r);
    }

    @PluginMethod
    public void pedirBateria(PluginCall call) {
        Context c = getContext();
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        } catch (Exception e) {
            try { Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS); i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); c.startActivity(i); } catch (Exception ignored) {}
        }
        call.resolve();
    }
}
